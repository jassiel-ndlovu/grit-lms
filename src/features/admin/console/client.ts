/**
 * Action clients, gates and the audit writer for the admin console
 * (docs/revamp/contracts/admin.md 1). Server only.
 */

import "server-only";

import { z } from "zod";

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";
import { viewerActionClient } from "@/lib/safe-action";
import { requireViewer, ViewerError, type Viewer } from "@/lib/viewer";

import { adminLevelAllowed, AdminError, targetProblem, type AdminLevel } from "./core";

export type Tx = Prisma.TransactionClient;
export type Admin = { userId: string; name: string; hasOverride: boolean };
export const TX = { timeout: 30_000 };

/** The reason every action takes. */
export const reason = z.string().trim().min(3).max(500);
export const id = z.string().min(1).max(64);
export const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Must be a date");
export const requestId = z.string().uuid().optional();
export const confirm = z.string().max(320);
export const cursor = z.string().max(500).optional();
export const limit = z.number().int().min(1).max(200).optional();

function adminOf(viewer: Viewer): Admin {
  return { userId: viewer.user.id, name: viewer.user.name, hasOverride: viewer.permissions.includes("admin.override") };
}

/** For queries: the viewer, checked for the level. */
export async function requireAdmin(level: AdminLevel = "read"): Promise<Admin> {
  const viewer = await requireViewer();
  if (!adminLevelAllowed(viewer, level)) throw new ViewerError("FORBIDDEN");
  return adminOf(viewer);
}

/** Action client for a level. Adds `ctx.admin`. */
export function adminClient(level: AdminLevel) {
  return viewerActionClient.use(async ({ next, ctx }) => {
    const viewer = (ctx as { viewer: Viewer }).viewer;
    if (!adminLevelAllowed(viewer, level)) throw new ViewerError("FORBIDDEN");
    return next({ ctx: { admin: adminOf(viewer) } });
  });
}

export const readClient = adminClient("read");
export const writeClient = adminClient("write");
export const destructiveClient = adminClient("destructive");
export const impersonateClient = adminClient("impersonate");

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
