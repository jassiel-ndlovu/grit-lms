"use server";

/** Admin console platform operations, write side (docs/revamp/contracts/admin.md 5). */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";
import { sendQueuedNow } from "@/lib/email/queue";

import { audit, id, reason, TX, writeClient, type Admin } from "./client";
import { AdminError } from "./core";

function done<T>(r: T): T {
  revalidatePath("/dashboard/admin/ops", "layout");
  return r;
}

/**
 * Sends an email again. A FAILED or SUPPRESSED row is queued again as it is;
 * a SENT one is copied under a new key. Sign-in mail (priority AUTH) is never
 * resent: its link has been removed from the row; the person asks again.
 */
export const adminResendEmail = writeClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const e = await prisma.outboundEmail.findUnique({ where: { id: p.id } });
    if (!e) throw new AdminError("NOT_FOUND", "No such email");
    if (e.priority === "AUTH") throw new AdminError("CONFLICT", "Sign-in emails can't be resent; ask the person to request a new one");
    if (e.status === "QUEUED" || e.status === "SENDING") throw new AdminError("CONFLICT", "It is still being sent");
    const now = new Date();
    const r = await prisma.$transaction(async (tx) => {
      let key = e.idempotencyKey;
      if (e.status === "SENT") {
        key = `${e.idempotencyKey.slice(0, 220)}:resend:${now.getTime()}`;
        await tx.outboundEmail.create({
          data: { idempotencyKey: key, userId: e.userId, toEmail: e.toEmail, workspaceId: e.workspaceId, template: e.template, category: e.category, priority: e.priority, data: e.data as Prisma.InputJsonValue },
        });
      } else {
        await tx.outboundEmail.update({ where: { id: e.id }, data: { status: "QUEUED", attempts: 0, nextAttemptAt: now, lockedUntil: null, lastError: null } });
      }
      const auditId = await audit(tx, admin, { workspaceId: e.workspaceId, action: "admin.email.resend", targetType: "OutboundEmail", targetId: e.id, reason: p.reason, extra: { template: e.template, previousStatus: e.status } });
      return { key, auditId };
    }, TX);
    const [outcome] = await sendQueuedNow([r.key]);
    return done({ outcome: outcome?.outcome ?? "skipped", auditId: r.auditId });
  });

/** Stops queued mail: one row, or every queued row to an address. */
export const adminSuppressEmail = writeClient
  .schema(z.union([
    z.object({ id, reason }),
    z.object({ to: z.string().trim().toLowerCase().email().max(254), reason }),
  ]))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const where: Prisma.OutboundEmailWhereInput = "id" in p ? { id: p.id, status: { in: ["QUEUED", "FAILED"] } } : { toEmail: { equals: p.to, mode: "insensitive" }, status: "QUEUED" };
      const r = await tx.outboundEmail.updateMany({ where, data: { status: "SUPPRESSED", lockedUntil: null, lastError: "suppressed by Nexa admin" } });
      if (r.count === 0) return { suppressed: 0, auditId: null };
      const auditId = await audit(tx, admin, {
        action: "admin.email.suppress", targetType: "id" in p ? "OutboundEmail" : "EmailAddress", targetId: "id" in p ? p.id : null, reason: p.reason,
        extra: { count: r.count, byAddress: !("id" in p) },
      });
      return { suppressed: r.count, auditId };
    }, TX));
  });

/** Puts a failed outgoing webhook back in the queue; the webhooks job sends it within minutes. */
export const adminRetryWebhookDelivery = writeClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const d = await tx.webhookDelivery.findUnique({ where: { id: p.id }, select: { status: true, endpoint: { select: { workspaceId: true, active: true } } } });
      if (!d) throw new AdminError("NOT_FOUND", "No such delivery");
      if (d.status !== "FAILED") throw new AdminError("CONFLICT", `It is ${d.status}`);
      if (!d.endpoint.active) throw new AdminError("CONFLICT", "The endpoint is turned off; the workspace has to turn it back on first");
      await tx.webhookDelivery.update({ where: { id: p.id }, data: { status: "PENDING", nextAttemptAt: new Date(), lockedUntil: null } });
      const auditId = await audit(tx, admin, { workspaceId: d.endpoint.workspaceId, action: "admin.webhook.retry", targetType: "WebhookDelivery", targetId: p.id, reason: p.reason });
      return { status: "PENDING" as const, auditId };
    }, TX));
  });

/** Clears a sign-in throttle row, so a locked-out person can try again now. */
export const adminClearRateLimit = writeClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const row = await tx.rateLimit.findUnique({ where: { id: p.id }, select: { key: true, count: true } });
      if (!row) return { changed: false, auditId: null };
      await tx.rateLimit.delete({ where: { id: p.id } });
      const auditId = await audit(tx, admin, { action: "admin.rate_limit.clear", targetType: "RateLimit", targetId: p.id, reason: p.reason, extra: { key: row.key, count: row.count } });
      return { changed: true, auditId };
    }, TX));
  });
