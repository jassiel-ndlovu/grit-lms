"use server";

/**
 * Trust and safety, write side (docs/revamp/contracts/admin.md 8.9, 8.10).
 * Each takes a reason, writes one AuditLog row and returns `auditId`.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { ANNOUNCEMENT_PERSONAS, announcementProblem, dismissibleFor } from "@/features/notifications/announcements/core";
import { forgetBlockedCidrs, recordAuthEvent } from "@/features/auth/abuse";
import { normaliseCidr } from "@/features/auth/abuse-core";
import { prisma } from "@/lib/db";

import { type Admin, audit, id, isoDate, opsClient, priorResult, reason, requestId, securityClient, targetUser, TX } from "./client";
import { AdminError } from "./core";

function done<T>(r: T): T {
  revalidatePath("/dashboard/admin", "layout");
  return r;
}

const adminOf = (ctx: unknown) => (ctx as { admin: Admin }).admin;

function future(s: string | undefined, label: string): Date | null {
  if (!s) return null;
  const d = new Date(s);
  if (d <= new Date()) throw new AdminError("INVALID", `${label} must be in the future`);
  return d;
}

/* ------------------------------------------------------------------------- */
/* 8.10 Blocked IPs                                                          */
/* ------------------------------------------------------------------------- */

/** Refuses an address or range on sign-in and sign-up, until `until` or for good. */
export const adminBlockIp = opsClient
  .schema(z.object({ cidr: z.string().trim().min(2).max(64), until: isoDate.optional(), reason, requestId }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    const ACTION = "admin.ip.block";
    type Result = { id: string };
    const prior = await priorResult<Result>(ACTION, p.requestId);
    if (prior) return prior;
    const cidr = normaliseCidr(p.cidr);
    if (!cidr) throw new AdminError("INVALID", "Give an address or a range such as 203.0.113.0/24");
    const expiresAt = future(p.until, "The end");
    const r = await prisma.$transaction(async (tx) => {
      const row = await tx.blockedIp.create({ data: { cidr, reason: p.reason, expiresAt, createdById: admin.userId }, select: { id: true } });
      const result: Result = { id: row.id };
      const auditId = await audit(tx, admin, { action: ACTION, targetType: "BlockedIp", targetId: row.id, reason: p.reason, requestId: p.requestId, after: { cidr, expiresAt: expiresAt?.toISOString() ?? null }, result });
      return { ...result, auditId };
    }, TX);
    forgetBlockedCidrs();
    return done(r);
  });

export const adminUnblockIp = opsClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    const r = await prisma.$transaction(async (tx) => {
      const row = await tx.blockedIp.findUnique({ where: { id: p.id }, select: { cidr: true, removedAt: true, expiresAt: true } });
      if (!row) throw new AdminError("NOT_FOUND", "No such block");
      if (row.removedAt) return { changed: false, auditId: null };
      await tx.blockedIp.update({ where: { id: p.id }, data: { removedAt: new Date() } });
      const auditId = await audit(tx, admin, { action: "admin.ip.unblock", targetType: "BlockedIp", targetId: p.id, reason: p.reason, before: { cidr: row.cidr, expiresAt: row.expiresAt?.toISOString() ?? null } });
      return { changed: true, auditId };
    }, TX);
    forgetBlockedCidrs();
    return done(r);
  });

/* ------------------------------------------------------------------------- */
/* 8.10 Account locks                                                        */
/* ------------------------------------------------------------------------- */

const LOCK_DEFAULT_MS = 24 * 3_600_000;

/** Stops sign-in until `until` (default 24 hours) and signs the account out everywhere. */
export const adminLockUser = securityClient
  .schema(z.object({ userId: id, until: isoDate.optional(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    const until = future(p.until, "The lock's end") ?? new Date(Date.now() + LOCK_DEFAULT_MS);
    const r = await prisma.$transaction(async (tx) => {
      const u = await targetUser(tx, admin, p.userId, "suspend");
      const cur = await tx.user.findUnique({ where: { id: u.id }, select: { lockedUntil: true } });
      if (cur?.lockedUntil && cur.lockedUntil.getTime() === until.getTime()) return { changed: false, auditId: null };
      await tx.user.update({ where: { id: u.id }, data: { lockedUntil: until } });
      const s = await tx.session.deleteMany({ where: { userId: u.id } });
      const auditId = await audit(tx, admin, { action: "admin.user.lock", targetType: "User", targetId: u.id, reason: p.reason, before: { lockedUntil: cur?.lockedUntil?.toISOString() ?? null }, after: { lockedUntil: until.toISOString() }, extra: { sessionsEnded: s.count } });
      return { changed: true, auditId };
    }, TX);
    if (r.changed) await recordAuthEvent({ kind: "LOCKED", userId: p.userId });
    return done(r);
  });

/** Clears a lock, whether an admin or the automatic lockout set it. */
export const adminUnlockUser = securityClient
  .schema(z.object({ userId: id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    const r = await prisma.$transaction(async (tx) => {
      const u = await targetUser(tx, admin, p.userId, "other");
      const cur = await tx.user.findUnique({ where: { id: u.id }, select: { lockedUntil: true } });
      if (!cur?.lockedUntil || cur.lockedUntil <= new Date()) {
        if (cur?.lockedUntil) await tx.user.update({ where: { id: u.id }, data: { lockedUntil: null } });
        return { changed: false, auditId: null };
      }
      await tx.user.update({ where: { id: u.id }, data: { lockedUntil: null } });
      const auditId = await audit(tx, admin, { action: "admin.user.unlock", targetType: "User", targetId: u.id, reason: p.reason, before: { lockedUntil: cur.lockedUntil.toISOString() }, after: { lockedUntil: null } });
      return { changed: true, auditId };
    }, TX);
    if (r.changed) await recordAuthEvent({ kind: "UNLOCKED", userId: p.userId });
    return done(r);
  });

/* ------------------------------------------------------------------------- */
/* 8.9 Announcements                                                         */
/* ------------------------------------------------------------------------- */

const fields = {
  kind: z.enum(["INFO", "WARNING", "MAINTENANCE"]),
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(1000),
  linkUrl: z.string().trim().max(300).nullable().optional(),
  startsAt: isoDate,
  endsAt: isoDate,
  dismissible: z.boolean().optional(),
  personas: z.array(z.enum(ANNOUNCEMENT_PERSONAS)).max(4).optional(),
  workspaceIds: z.array(id).max(200).optional(),
  branchIds: z.array(id).max(200).optional(),
  tierKeys: z.array(z.enum(["CORE", "PLUS", "PRO"])).max(3).optional(),
};

type Fields = z.infer<z.ZodObject<typeof fields>>;

function rowOf(p: Fields) {
  const data = {
    kind: p.kind, title: p.title, body: p.body, linkUrl: p.linkUrl || null,
    startsAt: new Date(p.startsAt), endsAt: new Date(p.endsAt),
    dismissible: dismissibleFor(p.kind, p.dismissible ?? true),
    personas: [...new Set(p.personas ?? [])], workspaceIds: [...new Set(p.workspaceIds ?? [])],
    branchIds: [...new Set(p.branchIds ?? [])], tierKeys: [...new Set(p.tierKeys ?? [])],
  };
  const problem = announcementProblem(data);
  if (problem) throw new AdminError("INVALID", problem);
  return data;
}

const snap = (d: ReturnType<typeof rowOf>) => ({ ...d, startsAt: d.startsAt.toISOString(), endsAt: d.endsAt.toISOString() });

export const adminCreateAnnouncement = opsClient
  .schema(z.object({ ...fields, reason, requestId }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    const ACTION = "admin.announcement.create";
    type Result = { id: string };
    const prior = await priorResult<Result>(ACTION, p.requestId);
    if (prior) return prior;
    const data = rowOf(p);
    return done(await prisma.$transaction(async (tx) => {
      const row = await tx.announcement.create({ data: { ...data, createdById: admin.userId }, select: { id: true } });
      const result: Result = { id: row.id };
      const auditId = await audit(tx, admin, { action: ACTION, targetType: "Announcement", targetId: row.id, reason: p.reason, requestId: p.requestId, after: snap(data), result });
      return { ...result, auditId };
    }, TX));
  });

/** Replaces every field. An archived announcement can't be changed. */
export const adminUpdateAnnouncement = opsClient
  .schema(z.object({ id, ...fields, reason, requestId }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    const data = rowOf(p);
    return done(await prisma.$transaction(async (tx) => {
      const cur = await tx.announcement.findUnique({ where: { id: p.id } });
      if (!cur) throw new AdminError("NOT_FOUND", "No such announcement");
      if (cur.archivedAt) throw new AdminError("CONFLICT", "It's archived");
      await tx.announcement.update({ where: { id: p.id }, data });
      const before = snap({
        kind: cur.kind, title: cur.title, body: cur.body, linkUrl: cur.linkUrl, startsAt: cur.startsAt, endsAt: cur.endsAt, dismissible: cur.dismissible,
        personas: cur.personas, workspaceIds: cur.workspaceIds, branchIds: cur.branchIds, tierKeys: cur.tierKeys,
      } as ReturnType<typeof rowOf>);
      const auditId = await audit(tx, admin, { action: "admin.announcement.update", targetType: "Announcement", targetId: p.id, reason: p.reason, requestId: p.requestId, before, after: snap(data) });
      return { id: p.id, auditId };
    }, TX));
  });

/** Takes it down at once and keeps it in the list as archived. */
export const adminArchiveAnnouncement = opsClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      const cur = await tx.announcement.findUnique({ where: { id: p.id }, select: { archivedAt: true, title: true } });
      if (!cur) throw new AdminError("NOT_FOUND", "No such announcement");
      if (cur.archivedAt) return { changed: false, auditId: null };
      await tx.announcement.update({ where: { id: p.id }, data: { archivedAt: new Date() } });
      const auditId = await audit(tx, admin, { action: "admin.announcement.archive", targetType: "Announcement", targetId: p.id, reason: p.reason, extra: { title: cur.title } });
      return { changed: true, auditId };
    }, TX));
  });
