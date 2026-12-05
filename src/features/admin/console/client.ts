/**
 * Action clients, gates and the audit writer for the admin console
 * (docs/revamp/contracts/admin.md 1). Server only.
 */

import "server-only";

import { headers } from "next/headers";
import { cache } from "react";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { viewerActionClient } from "@/lib/safe-action";
import { requireViewer, ViewerError, type Viewer } from "@/lib/viewer";
import type { Permission } from "@/lib/viewer-core";

import {
  ADMIN_IDLE_MINUTES_DEFAULT, ADMIN_SESSION_HOURS_DEFAULT, adminAllowed, AdminError, adminSessionProblem, envMinutes, ipAllowed, targetProblem,
  type AdminPermission,
} from "./core";

export type Tx = Prisma.TransactionClient;
export type Admin = { userId: string; name: string; hasOverride: boolean; permissions: readonly Permission[] };
export const TX = { timeout: 30_000 };

/** The reason every action takes. */
export const reason = z.string().trim().min(3).max(500);
export const id = z.string().min(1).max(64);
export const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Must be a date");
export const requestId = z.string().uuid().optional();
export const confirm = z.string().max(320);
export const cursor = z.string().max(500).optional();
export const limit = z.number().int().min(1).max(200).optional();
/** Destructive actions: describe the change instead of making it (contracts/admin.md 8.0). */
export const dryRun = z.boolean().optional();

function adminOf(viewer: Viewer): Admin {
  return { userId: viewer.user.id, name: viewer.user.name, hasOverride: viewer.permissions.includes("admin.override"), permissions: viewer.permissions };
}

/** The address the request came from: the first x-forwarded-for hop, which Vercel sets. */
async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

/**
 * The admin sign-in rules (contracts/admin.md 8.2), once per request:
 * the request from an allowed IP range, and a console
 * session neither too old nor idle. Refused sessions are ended.
 */
// Two-step sign-in is not required here: Nexa admins get the same "remind me
// tomorrow" nudge as owners (viewer.user.twoFactorRequired), so nobody is
// locked out before they have set it up (owner decision, 2026-11-20 and 2026-12-05).
const checkAdminSignIn = cache(async (userId: string): Promise<void> => {
  const ip = await clientIp();
  if (!ipAllowed(ip, process.env.ADMIN_IP_ALLOWLIST)) {
    await prisma.auditLog.create({ data: { workspaceId: null, actorUserId: userId, action: "admin.ip_refused", targetType: "User", targetId: userId, data: { ip } } });
    throw new AdminError("IP_NOT_ALLOWED", "The admin console can't be used from this network");
  }
  const s = await auth();
  if (!s?.session) throw new ViewerError("UNAUTHENTICATED");
  const row = await prisma.session.findUnique({ where: { id: s.session.id }, select: { createdAt: true, adminSeenAt: true } });
  if (!row) throw new ViewerError("UNAUTHENTICATED");
  const now = new Date();
  const problem = adminSessionProblem(row, {
    maxHours: envMinutes(process.env.ADMIN_SESSION_HOURS, ADMIN_SESSION_HOURS_DEFAULT),
    idleMinutes: envMinutes(process.env.ADMIN_IDLE_MINUTES, ADMIN_IDLE_MINUTES_DEFAULT),
  }, now);
  if (problem) {
    await prisma.session.deleteMany({ where: { id: s.session.id } });
    throw new AdminError("REAUTH_REQUIRED", problem === "IDLE" ? "You were away from the admin console for a while; sign in again" : "Admin sessions last 12 hours; sign in again");
  }
  if (!row.adminSeenAt || now.getTime() - row.adminSeenAt.getTime() > 60_000) {
    await prisma.session.update({ where: { id: s.session.id }, data: { adminSeenAt: now } });
  }
});

function allowed(viewer: Viewer, permission: AdminPermission): void {
  if (!adminAllowed(viewer, permission)) throw new ViewerError("FORBIDDEN");
}

/** For queries and routes: the admin, checked for the permission and the sign-in rules. */
export async function requireAdmin(permission: AdminPermission = "admin.console"): Promise<Admin> {
  const viewer = await requireViewer();
  allowed(viewer, permission);
  await checkAdminSignIn(viewer.user.id);
  return adminOf(viewer);
}

/** Action client for a permission (contracts/admin.md 8.1). Adds `ctx.admin`. */
export function adminClient(permission: AdminPermission) {
  return viewerActionClient.use(async ({ next, ctx }) => {
    const viewer = (ctx as { viewer: Viewer }).viewer;
    allowed(viewer, permission);
    await checkAdminSignIn(viewer.user.id);
    return next({ ctx: { admin: adminOf(viewer) } });
  });
}

export const consoleClient = adminClient("admin.console");
export const accountsClient = adminClient("admin.accounts");
export const securityClient = adminClient("admin.security");
export const moneyClient = adminClient("admin.money");
export const refundClient = adminClient("admin.refund");
export const pricingClient = adminClient("admin.pricing");
export const opsClient = adminClient("admin.ops");
export const deleteClient = adminClient("admin.delete");
export const mergeClient = adminClient("admin.merge");
export const staffClient = adminClient("admin.staff");
export const impersonateClient = adminClient("admin.impersonate");

/** Writes one AuditLog row; returns its id. */
export async function audit(
  tx: Tx,
  admin: Admin,
  row: { workspaceId?: string | null; action: string; targetType: string; targetId: string | null; reason: string; requestId?: string; before?: unknown; after?: unknown; extra?: Record<string, unknown>; result?: unknown },
): Promise<string> {
  const data: Record<string, unknown> = { reason: row.reason, ...(row.extra ?? {}) };
  if (row.requestId) data.requestId = row.requestId;
  if (row.before !== undefined) data.before = row.before;
  if (row.after !== undefined) data.after = row.after;
  if (row.result !== undefined) data.result = row.result;
  const r = await tx.auditLog.create({
    data: {
      workspaceId: row.workspaceId ?? null, actorUserId: admin.userId, impersonatorUserId: null,
      action: row.action, targetType: row.targetType, targetId: row.targetId, data: data as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
  return r.id;
}

/**
 * The earlier result of a create action with this requestId, or null. A
 * repeat returns it unchanged (contracts/admin.md 1, idempotency).
 */
export async function priorResult<T>(action: string, rid: string | undefined): Promise<(T & { auditId: string }) | null> {
  if (!rid) return null;
  const row = await prisma.auditLog.findFirst({
    where: { action, data: { path: ["requestId"], equals: rid } },
    select: { id: true, data: true },
  });
  if (!row) return null;
  const result = (row.data as { result?: T } | null)?.result;
  return result ? { ...result, auditId: row.id } : null;
}

/** Loads a user the admin may act on, or throws. */
export async function targetUser(tx: Tx | typeof prisma, admin: Admin, userId: string, action: Parameters<typeof targetProblem>[0]["action"]) {
  const u = await tx.user.findUnique({
    where: { id: userId },
    select: {
      id: true, name: true, email: true, username: true, emailIsPlaceholder: true, platformRole: true, role: true,
      deletedAt: true, deletionRequestedAt: true, suspendedAt: true, suspendedUntil: true, emailConfirmed: true, twoFactorEnabled: true,
    },
  });
  if (!u) throw new AdminError("NOT_FOUND", "No such account");
  const problem = targetProblem({ actorUserId: admin.userId, targetUserId: u.id, targetIsNexaAdmin: u.platformRole === "NEXA_ADMIN", actorHasOverride: admin.hasOverride, action });
  if (problem) throw new AdminError("FORBIDDEN", problem);
  return u;
}

export function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}
