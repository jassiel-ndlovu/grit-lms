"use server";

/**
 * Privacy and support, write side (docs/revamp/contracts/admin.md 8.12 to
 * 8.14). Each takes a reason (a support note is its own reason), writes one
 * AuditLog row and returns `auditId`.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requestAccountDeletionFor } from "@/features/users/deletion";
import { userOnHold } from "@/features/users/privacy";
import { prisma } from "@/lib/db";

import { accountsClient, type Admin, audit, confirm, consoleClient, deleteClient, id, priorResult, reason, requestId, staffClient, TX } from "./client";
import { AdminError, assertConfirm, userConfirmToken } from "./core";
import { dataRequestDueAt, holdTargetProblem, retentionProblem, retentionType, runProblem } from "./privacy-core";

function done<T>(r: T): T {
  revalidatePath("/dashboard/admin", "layout");
  return r;
}

const adminOf = (ctx: unknown) => (ctx as { admin: Admin }).admin;

async function nexaAdmin(userId: string | null) {
  if (!userId) return;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { platformRole: true, deletedAt: true } });
  if (!u || u.deletedAt || u.platformRole !== "NEXA_ADMIN") throw new AdminError("INVALID", "Assign it to a Nexa admin");
}

const userTokenSelect = { id: true, email: true, username: true, emailIsPlaceholder: true, deletedAt: true } as const;

/* ------------------------------------------------------------------------- */
/* 8.12 Data requests                                                        */
/* ------------------------------------------------------------------------- */

/** A request that came by email or through support. It starts RECEIVED; verify the person before running it. */
export const adminCreateDataRequest = deleteClient
  .schema(z.object({ kind: z.enum(["EXPORT", "DELETION"]), userId: id, via: z.enum(["SUPPORT", "EMAIL"]), supportQueryId: id.optional(), reason, requestId }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    const ACTION = "admin.data_request.create";
    type Result = { id: string; dueAt: string };
    const prior = await priorResult<Result>(ACTION, p.requestId);
    if (prior) return prior;
    return done(await prisma.$transaction(async (tx) => {
      const u = await tx.user.findUnique({ where: { id: p.userId }, select: { deletedAt: true } });
      if (!u) throw new AdminError("NOT_FOUND", "No such account");
      if (u.deletedAt) throw new AdminError("CONFLICT", "This account was already deleted");
      if (p.supportQueryId && !(await tx.supportQuery.count({ where: { id: p.supportQueryId } }))) throw new AdminError("NOT_FOUND", "No such support query");
      const now = new Date();
      const row = await tx.dataRequest.create({
        data: { kind: p.kind, userId: p.userId, via: p.via, receivedAt: now, dueAt: dataRequestDueAt(now), supportQueryId: p.supportQueryId ?? null, createdById: admin.userId },
        select: { id: true, dueAt: true },
      });
      const result: Result = { id: row.id, dueAt: row.dueAt.toISOString() };
      const auditId = await audit(tx, admin, { action: ACTION, targetType: "DataRequest", targetId: row.id, reason: p.reason, requestId: p.requestId, extra: { kind: p.kind, userId: p.userId, via: p.via }, result });
      return { ...result, auditId };
    }, TX));
  });

/** Records how the person's identity was checked. The request can then be run. */
export const adminVerifyDataRequest = deleteClient
  .schema(z.object({ id, how: z.string().trim().min(3).max(500), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      const r = await tx.dataRequest.findUnique({ where: { id: p.id }, select: { status: true, verifiedAt: true, userId: true } });
      if (!r) throw new AdminError("NOT_FOUND", "No such request");
      if (r.status === "DONE" || r.status === "REFUSED") throw new AdminError("CONFLICT", `It is ${r.status.toLowerCase()}`);
      if (r.verifiedAt) return { changed: false, auditId: null };
      await tx.dataRequest.update({ where: { id: p.id }, data: { verifiedAt: new Date(), verifiedById: admin.userId, verifiedHow: p.how, status: "IN_PROGRESS" } });
      const auditId = await audit(tx, admin, { action: "admin.data_request.verify", targetType: "DataRequest", targetId: p.id, reason: p.reason, extra: { how: p.how, userId: r.userId } });
      return { changed: true, auditId };
    }, TX));
  });

export const adminAssignDataRequest = deleteClient
  .schema(z.object({ id, toUserId: id.nullable(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    await nexaAdmin(p.toUserId);
    return done(await prisma.$transaction(async (tx) => {
      const r = await tx.dataRequest.findUnique({ where: { id: p.id }, select: { assignedToId: true } });
      if (!r) throw new AdminError("NOT_FOUND", "No such request");
      if (r.assignedToId === p.toUserId) return { changed: false, auditId: null };
      await tx.dataRequest.update({ where: { id: p.id }, data: { assignedToId: p.toUserId } });
      const auditId = await audit(tx, admin, { action: "admin.data_request.assign", targetType: "DataRequest", targetId: p.id, reason: p.reason, before: { assignedToId: r.assignedToId }, after: { assignedToId: p.toUserId } });
      return { changed: true, auditId };
    }, TX));
  });

/**
 * Runs a verified request. An export returns `downloadUrl`: the admin
 * downloads the file there (that marks the request DONE) and sends it to
 * the person. A deletion schedules the usual 14-day deletion; the request
 * is DONE once the account is anonymised. To delete at once, use
 * `adminDeleteNow`, which needs a second admin. `confirm` is the person's
 * confirm token.
 */
export const adminRunDataRequest = deleteClient
  .schema(z.object({ id, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    const r = await prisma.dataRequest.findUnique({ where: { id: p.id }, select: { kind: true, status: true, verifiedAt: true, via: true, userId: true } });
    if (!r) throw new AdminError("NOT_FOUND", "No such request");
    const problem = runProblem(r);
    if (problem) throw new AdminError("CONFLICT", problem);
    const u = await prisma.user.findUnique({ where: { id: r.userId }, select: userTokenSelect });
    if (!u) throw new AdminError("NOT_FOUND", "No such account");
    assertConfirm(p.confirm, userConfirmToken(u));
    if (u.deletedAt) throw new AdminError("CONFLICT", "This account was already deleted");
    if (r.kind === "EXPORT") {
      await prisma.dataRequest.update({ where: { id: p.id }, data: { status: "IN_PROGRESS" } });
      const auditId = await prisma.$transaction((tx) => audit(tx, admin, { action: "admin.data_request.run", targetType: "DataRequest", targetId: p.id, reason: p.reason, extra: { kind: r.kind, userId: r.userId } }));
      return done({ status: "IN_PROGRESS" as const, completion: null, downloadUrl: `/api/admin/data-requests/${p.id}/export`, auditId });
    }
    if (await userOnHold(r.userId)) throw new AdminError("LEGAL_HOLD", "This account is under a legal hold");
    let deleteOn: string;
    try {
      deleteOn = (await requestAccountDeletionFor(r.userId, { actorUserId: admin.userId, workspaceId: null })).deleteOn;
    } catch (e) {
      throw new AdminError("CONFLICT", (e as Error).message);
    }
    const completion = { scheduledFor: deleteOn };
    await prisma.dataRequest.update({ where: { id: p.id }, data: { status: "IN_PROGRESS", completion } });
    const auditId = await prisma.$transaction((tx) => audit(tx, admin, { action: "admin.data_request.run", targetType: "DataRequest", targetId: p.id, reason: p.reason, extra: { kind: r.kind, userId: r.userId, deleteOn } }));
    return done({ status: "IN_PROGRESS" as const, completion, downloadUrl: null, auditId });
  });

export const adminRefuseDataRequest = deleteClient
  .schema(z.object({ id, refusedReason: z.string().trim().min(3).max(1000), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      const r = await tx.dataRequest.findUnique({ where: { id: p.id }, select: { status: true } });
      if (!r) throw new AdminError("NOT_FOUND", "No such request");
      if (r.status === "REFUSED") return { changed: false, auditId: null };
      if (r.status === "DONE") throw new AdminError("CONFLICT", "It is done");
      await tx.dataRequest.update({ where: { id: p.id }, data: { status: "REFUSED", refusedReason: p.refusedReason, completedAt: new Date() } });
      const auditId = await audit(tx, admin, { action: "admin.data_request.refuse", targetType: "DataRequest", targetId: p.id, reason: p.reason, extra: { refusedReason: p.refusedReason } });
      return { changed: true, auditId };
    }, TX));
  });

/* ------------------------------------------------------------------------- */
/* 8.13 Retention and legal holds                                            */
/* ------------------------------------------------------------------------- */

/**
 * Changes how long one kind of data is kept, or switches the rule on or off.
 * Needs admin.delete and admin.staff. `confirm` is the data type. Turning a
 * rule on deletes production rows at the next housekeeping run.
 */
export const adminSetRetentionRule = deleteClient
  .schema(z.object({ dataType: z.string().trim().min(1).max(40), keepDays: z.number().int().optional(), enabled: z.boolean().optional(), reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    if (!admin.permissions.includes("admin.staff")) throw new AdminError("FORBIDDEN", "This needs admin.staff as well");
    const t = retentionType(p.dataType);
    if (!t) throw new AdminError("INVALID", "Unknown data type");
    assertConfirm(p.confirm, t.dataType);
    return done(await prisma.$transaction(async (tx) => {
      const cur = await tx.retentionRule.findUnique({ where: { dataType: t.dataType }, select: { keepDays: true, enabled: true } });
      const before = { keepDays: cur?.keepDays ?? t.defaultDays, enabled: cur?.enabled ?? false };
      const after = { keepDays: p.keepDays ?? before.keepDays, enabled: p.enabled ?? before.enabled };
      const problem = retentionProblem(t.dataType, after.keepDays);
      if (problem) throw new AdminError("INVALID", problem);
      if (cur && before.keepDays === after.keepDays && before.enabled === after.enabled) return { before, after, auditId: null };
      await tx.retentionRule.upsert({ where: { dataType: t.dataType }, create: { dataType: t.dataType, ...after, updatedById: admin.userId }, update: { ...after, updatedById: admin.userId } });
      const auditId = await audit(tx, admin, { action: "admin.retention.set", targetType: "RetentionRule", targetId: t.dataType, reason: p.reason, before, after });
      return { before, after, auditId };
    }, TX));
  });

/** Stops every deletion of one account's or one workspace's data until released. */
export const adminPlaceLegalHold = staffClient
  .schema(z.object({ userId: id.optional(), workspaceId: id.optional(), reason: z.string().trim().min(3).max(1000) }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    const problem = holdTargetProblem(p);
    if (problem) throw new AdminError("INVALID", problem);
    return done(await prisma.$transaction(async (tx) => {
      if (p.userId && !(await tx.user.count({ where: { id: p.userId } }))) throw new AdminError("NOT_FOUND", "No such account");
      if (p.workspaceId && !(await tx.workspace.count({ where: { id: p.workspaceId } }))) throw new AdminError("NOT_FOUND", "No such workspace");
      const row = await tx.legalHold.create({ data: { userId: p.userId ?? null, workspaceId: p.workspaceId ?? null, reason: p.reason, createdById: admin.userId }, select: { id: true } });
      const auditId = await audit(tx, admin, { workspaceId: p.workspaceId ?? null, action: "admin.legal_hold.place", targetType: p.userId ? "User" : "Workspace", targetId: p.userId ?? p.workspaceId!, reason: p.reason.slice(0, 500), extra: { holdId: row.id } });
      return { id: row.id, auditId };
    }, TX));
  });

/** `confirm` is the account's confirm token, or the workspace's slug. */
export const adminReleaseLegalHold = staffClient
  .schema(z.object({ id, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      const h = await tx.legalHold.findUnique({ where: { id: p.id }, select: { userId: true, workspaceId: true, releasedAt: true } });
      if (!h) throw new AdminError("NOT_FOUND", "No such hold");
      if (h.userId) {
        const u = await tx.user.findUniqueOrThrow({ where: { id: h.userId }, select: userTokenSelect });
        assertConfirm(p.confirm, userConfirmToken(u));
      } else {
        const w = await tx.workspace.findUniqueOrThrow({ where: { id: h.workspaceId! }, select: { slug: true } });
        assertConfirm(p.confirm, w.slug);
      }
      if (h.releasedAt) return { changed: false, auditId: null };
      await tx.legalHold.update({ where: { id: p.id }, data: { releasedAt: new Date(), releasedById: admin.userId, releaseReason: p.reason } });
      const auditId = await audit(tx, admin, { workspaceId: h.workspaceId, action: "admin.legal_hold.release", targetType: h.userId ? "User" : "Workspace", targetId: h.userId ?? h.workspaceId, reason: p.reason, extra: { holdId: p.id } });
      return { changed: true, auditId };
    }, TX));
  });

/* ------------------------------------------------------------------------- */
/* 8.14 Support                                                              */
/* ------------------------------------------------------------------------- */

export const adminAssignSupportQuery = accountsClient
  .schema(z.object({ id, toUserId: id.nullable(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    await nexaAdmin(p.toUserId);
    return done(await prisma.$transaction(async (tx) => {
      const q = await tx.supportQuery.findUnique({ where: { id: p.id }, select: { assignedToId: true, workspaceId: true } });
      if (!q) throw new AdminError("NOT_FOUND", "No such query");
      if (q.assignedToId === p.toUserId) return { changed: false, auditId: null };
      await tx.supportQuery.update({ where: { id: p.id }, data: { assignedToId: p.toUserId } });
      const auditId = await audit(tx, admin, { workspaceId: q.workspaceId, action: "admin.support.assign", targetType: "SupportQuery", targetId: p.id, reason: p.reason, before: { assignedToId: q.assignedToId }, after: { assignedToId: p.toUserId } });
      return { changed: true, auditId };
    }, TX));
  });

/** An internal note on any query, a workspace's too. The requester never sees it. */
export const adminAddSupportNote = consoleClient
  .schema(z.object({ id, body: z.string().trim().min(1).max(5000) }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      const q = await tx.supportQuery.findUnique({ where: { id: p.id }, select: { workspaceId: true } });
      if (!q) throw new AdminError("NOT_FOUND", "No such query");
      const first = admin.name.split(" ")[0] || admin.name;
      const m = await tx.supportMessage.create({
        data: { queryId: p.id, authorUserId: admin.userId, authorName: `${first}, Nexa support`.slice(0, 120), fromStaff: true, internal: true, body: p.body },
        select: { id: true },
      });
      await tx.supportQuery.update({ where: { id: p.id }, data: { staffReadAt: new Date() } });
      const auditId = await audit(tx, admin, { workspaceId: q.workspaceId, action: "admin.support.note", targetType: "SupportQuery", targetId: p.id, reason: p.body.slice(0, 500), extra: { messageId: m.id } });
      return { messageId: m.id, auditId };
    }, TX));
  });

const topic = z.enum(["ACCOUNT", "CLASSES", "TESTS", "PAYMENTS", "SUBSCRIPTION", "APP", "OTHER"]);

/** Creates a canned reply, or with `id` replaces one. */
export const adminSaveCannedReply = accountsClient
  .schema(z.object({ id: id.optional(), title: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(5000), topic: topic.nullable().optional(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      const data = { title: p.title, body: p.body, topic: p.topic ?? null };
      let rowId: string;
      let before: unknown = undefined;
      if (p.id) {
        const cur = await tx.supportCannedReply.findUnique({ where: { id: p.id }, select: { title: true, body: true, topic: true, archivedAt: true } });
        if (!cur) throw new AdminError("NOT_FOUND", "No such reply");
        if (cur.archivedAt) throw new AdminError("CONFLICT", "It's archived");
        before = { title: cur.title, topic: cur.topic };
        rowId = (await tx.supportCannedReply.update({ where: { id: p.id }, data, select: { id: true } })).id;
      } else {
        rowId = (await tx.supportCannedReply.create({ data: { ...data, createdById: admin.userId }, select: { id: true } })).id;
      }
      const auditId = await audit(tx, admin, { action: "admin.support.canned_save", targetType: "SupportCannedReply", targetId: rowId, reason: p.reason, before, after: { title: p.title, topic: p.topic ?? null } });
      return { id: rowId, auditId };
    }, TX));
  });

export const adminArchiveCannedReply = accountsClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      const cur = await tx.supportCannedReply.findUnique({ where: { id: p.id }, select: { archivedAt: true, title: true } });
      if (!cur) throw new AdminError("NOT_FOUND", "No such reply");
      if (cur.archivedAt) return { changed: false, auditId: null };
      await tx.supportCannedReply.update({ where: { id: p.id }, data: { archivedAt: new Date() } });
      const auditId = await audit(tx, admin, { action: "admin.support.canned_archive", targetType: "SupportCannedReply", targetId: p.id, reason: p.reason, extra: { title: cur.title } });
      return { changed: true, auditId };
    }, TX));
  });
