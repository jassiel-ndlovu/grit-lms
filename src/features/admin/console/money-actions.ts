"use server";

/**
 * Admin console money actions (docs/revamp/contracts/admin.md 4). Each takes
 * a reason, writes one AuditLog row and returns `auditId`. Money moves and
 * changes that can't be undone need admin.override and a confirm token.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { Prisma } from "@/generated/prisma";
import { getBillingConfig } from "@/features/billing/data";
import { dayLabel, queueBillingEmail } from "@/features/billing/emails";
import { taxDetailsSnapshot } from "@/features/billing/tax";
import * as fees from "@/features/payments/fees";
import { nextInvoiceNumber } from "@/features/payments/settlement-rules";
import { handleStoredPaymentEvent } from "@/features/payments/webhooks";
import { prisma } from "@/lib/db";
import { enqueueEmail, sendQueuedNow } from "@/lib/email/queue";

import { assertPeriodOpen } from "./books-data";
import { type Admin, audit, confirm, id, isoDate, moneyClient, pricingClient, priorResult, reason, requestId, type Tx, TX } from "./client";
import {
  AdminError, assertConfirm, customInvoiceTotals, discountEditProblem, feeInvoiceTotals, tierAddProblem, tierPriceConfirmToken,
} from "./core";

const cents = z.number().int().min(0).max(100_000_000);
const line = z.object({ description: z.string().trim().min(1).max(200), quantity: z.number().int().min(1).max(10_000), unitPriceCents: cents, kind: z.enum(["ADDON", "CATCH_UP", "PASS_THROUGH"]).optional() });
const NXA = { role: "NEXA_ADMIN" as const };

function done<T>(r: T): T {
  revalidatePath("/dashboard/admin", "layout");
  return r;
}

/* ------------------------------------------------------------------------- */
/* 4.1 Discount codes                                                        */
/* ------------------------------------------------------------------------- */

export const adminUpdateDiscountCode = moneyClient
  .schema(z.object({
    id,
    description: z.string().trim().min(1).max(200).optional(),
    endsAt: isoDate.nullable().optional(),
    maxRedemptions: z.number().int().positive().nullable().optional(),
    maxPerWorkspace: z.number().int().positive().nullable().optional(),
    workspaceIds: z.array(id).max(500).optional(),
    percentBps: z.number().int().min(1).max(10_000).optional(),
    amountCents: z.number().int().positive().optional(),
    reason,
  }))
  .action(async ({ parsedInput: { id: codeId, reason: why, ...patch }, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const c = await tx.discountCode.findUnique({ where: { id: codeId } });
      if (!c) throw new AdminError("NOT_FOUND", "No such code");
      const problem = discountEditProblem(c, patch);
      if (problem) throw new AdminError("CONFLICT", problem);
      const pick = <K extends keyof typeof c>(keys: K[]) => Object.fromEntries(keys.map((k) => [k, c[k]]));
      const keys = Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined) as Array<keyof typeof patch>;
      if (keys.length === 0) return { changed: false, before: {}, after: {}, auditId: null };
      const data = { ...patch, ...(patch.endsAt !== undefined ? { endsAt: patch.endsAt ? new Date(patch.endsAt) : null } : {}) };
      const before = pick(keys as Array<keyof typeof c>);
      // Counts only while still in range, so a race with a redemption can't push the limit below the count.
      const r = await tx.discountCode.updateMany({
        where: { id: codeId, ...(patch.percentBps !== undefined || patch.amountCents !== undefined ? { redemptionCount: 0 } : {}), ...(patch.maxRedemptions != null ? { redemptionCount: { lte: patch.maxRedemptions } } : {}) },
        data,
      });
      if (r.count === 0) throw new AdminError("CONFLICT", "The code was used meanwhile; reload and try again");
      const auditId = await audit(tx, admin, { workspaceId: c.issuerWorkspaceId, action: "admin.discount.update", targetType: "DiscountCode", targetId: codeId, reason: why, before, after: patch });
      return { changed: true, before, after: patch, auditId };
    }, TX));
  });

export const adminReactivateDiscountCode = moneyClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const c = await tx.discountCode.findUnique({ where: { id: p.id }, select: { active: true, issuerWorkspaceId: true } });
      if (!c) throw new AdminError("NOT_FOUND", "No such code");
      if (c.active) return { changed: false, auditId: null };
      await tx.discountCode.update({ where: { id: p.id }, data: { active: true } });
      const auditId = await audit(tx, admin, { workspaceId: c.issuerWorkspaceId, action: "admin.discount.reactivate", targetType: "DiscountCode", targetId: p.id, reason: p.reason });
      return { changed: true, auditId };
    }, TX));
  });

/* ------------------------------------------------------------------------- */
/* 4.2 Platform invoices                                                     */
/* ------------------------------------------------------------------------- */

/**
 * Inserts with the next NX- number, in the same transaction as the invoice,
 * so the sequence has no gaps (invoices are voided, never deleted). Retries
 * when another invoice took the number first.
 */
async function withInvoiceNumber<T>(at: Date, write: (tx: Tx, number: string) => Promise<T>): Promise<T> {
  const year = at.getUTCFullYear();
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const last = await tx.platformInvoice.findFirst({ where: { number: { startsWith: `NX-${year}-` } }, orderBy: { number: "desc" }, select: { number: true } });
        return write(tx, nextInvoiceNumber(year, last?.number ?? null));
      }, TX);
    } catch (e) {
      const clash = e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
      if (!clash || attempt >= 4) throw e;
    }
  }
}

async function discountFor(tx: Tx, discountCodeId: string | null | undefined, workspaceId: string) {
  if (!discountCodeId) return null;
  const c = await tx.discountCode.findUnique({ where: { id: discountCodeId }, select: { id: true, code: true, kind: true, percentBps: true, amountCents: true, active: true, scope: true, issuerWorkspaceId: true, workspaceIds: true } });
  if (!c || !c.active || c.issuerWorkspaceId || c.scope === "PARENT_INVOICE") throw new AdminError("INVALID", "That code can't go on a Nexa invoice");
  if (c.workspaceIds.length && !c.workspaceIds.includes(workspaceId)) throw new AdminError("INVALID", "That code isn't for this workspace");
  return c;
}

/** Writes the lines and totals of a console invoice (custom lines, then discount and VAT lines). */
async function writeConsoleLines(tx: Tx, invoiceId: string, workspaceId: string, input: { lines: Array<z.infer<typeof line>>; discountCodeId?: string | null }) {
  const config = await getBillingConfig();
  const vatRateBps = config.vatRegistered ? config.vatRateBps : null;
  const d = await discountFor(tx, input.discountCodeId, workspaceId);
  const t = customInvoiceTotals({ lines: input.lines, discount: d, vatRateBps });
  await tx.platformInvoiceLine.deleteMany({ where: { invoiceId } });
  await tx.platformInvoiceLine.createMany({
    data: [
      ...t.lines.map((l, i) => ({ invoiceId, kind: input.lines[i].kind ?? ("ADDON" as const), description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents, amountCents: l.amountCents })),
      ...(t.discountCents > 0 ? [{ invoiceId, kind: "DISCOUNT" as const, description: `Discount ${d!.code}`, quantity: 1, unitPriceCents: -t.discountCents, amountCents: -t.discountCents, discountCodeId: d!.id }] : []),
      ...(t.vatCents > 0 ? [{ invoiceId, kind: "VAT" as const, description: `VAT ${vatRateBps! / 100}%`, quantity: 1, unitPriceCents: t.vatCents, amountCents: t.vatCents }] : []),
    ],
  });
  await tx.platformInvoice.update({
    where: { id: invoiceId },
    data: { subtotalCents: t.subtotalCents, discountCents: t.discountCents, creditCents: 0, vatRateBps, vatCents: t.vatCents, totalCents: t.totalCents },
  });
  return t;
}

export const adminCreatePlatformInvoice = moneyClient
  .schema(z.object({ workspaceId: id, dueAt: isoDate, lines: z.array(line).min(1).max(50), discountCodeId: id.optional(), issue: z.boolean(), reason, requestId }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const ACTION = "admin.platform_invoice.create";
    type Result = { id: string; number: string; totalCents: number; status: "DRAFT" | "OPEN" };
    const prior = await priorResult<Result>(ACTION, p.requestId);
    if (prior) return { ...prior, auditId: null };
    const now = new Date();
    const dueAt = new Date(p.dueAt);
    if (dueAt < new Date(now.getTime() - 60_000)) throw new AdminError("INVALID", "The due date has passed");
    if (!(await prisma.workspace.count({ where: { id: p.workspaceId } }))) throw new AdminError("NOT_FOUND", "No such workspace");
    const r = await withInvoiceNumber(now, async (tx, number) => {
      const status = p.issue ? "OPEN" as const : "DRAFT" as const;
      const inv = await tx.platformInvoice.create({ data: { number, consoleMade: true, workspaceId: p.workspaceId, opensPeriodStart: now, status, issuedAt: now, dueAt, taxDetails: await taxDetailsSnapshot(tx, p.workspaceId) }, select: { id: true } });
      const t = await writeConsoleLines(tx, inv.id, p.workspaceId, p);
      const result: Result = { id: inv.id, number, totalCents: t.totalCents, status };
      const auditId = await audit(tx, admin, { workspaceId: p.workspaceId, action: ACTION, targetType: "PlatformInvoice", targetId: inv.id, reason: p.reason, requestId: p.requestId, extra: { number, lines: p.lines.length, discountCodeId: p.discountCodeId ?? null }, result });
      return { ...result, auditId };
    });
    return done(r);
  });

async function editable(tx: Tx, invoiceId: string) {
  const inv = await tx.platformInvoice.findUnique({ where: { id: invoiceId }, select: { id: true, number: true, consoleMade: true, workspaceId: true, status: true, issuedAt: true, dueAt: true, totalCents: true, lines: true } });
  if (!inv) throw new AdminError("NOT_FOUND", "No such invoice");
  await assertPeriodOpen(tx, inv.issuedAt);
  if (!inv.consoleMade) throw new AdminError("CONFLICT", "Only invoices made in the console can be edited; void and re-issue a renewal instead");
  if (inv.status !== "DRAFT" && inv.status !== "OPEN") throw new AdminError("CONFLICT", `It is ${inv.status}`);
  const [pay, off] = await Promise.all([
    tx.payment.count({ where: { platformInvoiceId: invoiceId, status: { in: ["PENDING", "SUCCEEDED", "PARTIALLY_REFUNDED"] } } }),
    tx.offsitePayment.count({ where: { platformInvoiceId: invoiceId, voidedAt: null } }),
  ]);
  if (pay + off > 0) throw new AdminError("CONFLICT", "It has a payment; refund or void that first");
  return inv;
}

export const adminUpdatePlatformInvoice = moneyClient
  .schema(z.object({ id, dueAt: isoDate.optional(), lines: z.array(line).min(1).max(50).optional(), discountCodeId: id.nullable().optional(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const inv = await editable(tx, p.id);
      const before = { dueAt: inv.dueAt.toISOString(), totalCents: inv.totalCents, lines: inv.lines.map((l) => ({ kind: l.kind, description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents })) };
      if (p.dueAt) await tx.platformInvoice.update({ where: { id: inv.id }, data: { dueAt: new Date(p.dueAt) } });
      let totalCents = inv.totalCents;
      if (p.lines || p.discountCodeId !== undefined) {
        const custom = p.lines ?? inv.lines.filter((l) => l.kind === "ADDON" || l.kind === "CATCH_UP" || l.kind === "PASS_THROUGH").map((l) => ({ description: l.description, quantity: l.quantity, unitPriceCents: l.unitPriceCents, kind: l.kind as "ADDON" }));
        const keepCode = p.discountCodeId !== undefined ? p.discountCodeId : (inv.lines.find((l) => l.kind === "DISCOUNT")?.discountCodeId ?? null);
        totalCents = (await writeConsoleLines(tx, inv.id, inv.workspaceId, { lines: custom, discountCodeId: keepCode })).totalCents;
      }
      const after = { dueAt: p.dueAt ?? before.dueAt, totalCents, lines: p.lines ?? before.lines, discountCodeId: p.discountCodeId };
      const auditId = await audit(tx, admin, { workspaceId: inv.workspaceId, action: "admin.platform_invoice.update", targetType: "PlatformInvoice", targetId: inv.id, reason: p.reason, before, after });
      return { totalCents, before, after, auditId };
    }, TX));
  });

export const adminIssuePlatformInvoice = moneyClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const inv = await tx.platformInvoice.findUnique({ where: { id: p.id }, select: { status: true, workspaceId: true } });
      if (!inv) throw new AdminError("NOT_FOUND", "No such invoice");
      if (inv.status === "OPEN") return { changed: false, status: "OPEN" as const, auditId: null };
      if (inv.status !== "DRAFT") throw new AdminError("CONFLICT", `It is ${inv.status}`);
      await tx.platformInvoice.update({ where: { id: p.id }, data: { status: "OPEN", issuedAt: new Date(), taxDetails: await taxDetailsSnapshot(tx, inv.workspaceId) } });
      const auditId = await audit(tx, admin, { workspaceId: inv.workspaceId, action: "admin.platform_invoice.issue", targetType: "PlatformInvoice", targetId: p.id, reason: p.reason });
      return { changed: true, status: "OPEN" as const, auditId };
    }, TX));
  });

/**
 * Voids the invoice and issues an exact copy with a new number: same lines,
 * period, seat charges and credit notes, the next NX- number, and the same
 * kind (a renewal stays a renewal, a console invoice stays one).
 */
export const adminReissuePlatformInvoice = moneyClient
  .schema(z.object({ id, dueAt: isoDate.optional(), reason, confirm, requestId }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const ACTION = "admin.platform_invoice.reissue";
    type Result = { voidedId: string; newId: string; newNumber: string };
    const prior = await priorResult<Result>(ACTION, p.requestId);
    if (prior) return { ...prior, auditId: null };
    const old = await prisma.platformInvoice.findUnique({ where: { id: p.id }, include: { lines: true } });
    if (!old) throw new AdminError("NOT_FOUND", "No such invoice");
    assertConfirm(p.confirm, old.number);
    if (!["DRAFT", "OPEN", "PAST_DUE"].includes(old.status)) throw new AdminError("CONFLICT", `It is ${old.status}`);
    await assertPeriodOpen(prisma, old.issuedAt);
    const now = new Date();
    const consoleMade = old.consoleMade;
    const year = now.getUTCFullYear();
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await prisma.$transaction(async (tx) => {
          const paid = await tx.payment.count({ where: { platformInvoiceId: old.id, status: { in: ["PENDING", "SUCCEEDED", "PARTIALLY_REFUNDED"] } } })
            + await tx.offsitePayment.count({ where: { platformInvoiceId: old.id, voidedAt: null } });
          if (paid) throw new AdminError("CONFLICT", "It has a payment; refund or void that first");
          const last = await tx.platformInvoice.findFirst({ where: { number: { startsWith: `NX-${year}-` } }, orderBy: { number: "desc" }, select: { number: true } });
          const number = nextInvoiceNumber(year, last?.number ?? null);
          await tx.platformInvoice.update({ where: { id: old.id }, data: { status: "VOID", closesPeriodId: null, nextAttemptAt: null, dunningStage: "NONE" } });
          const fresh = await tx.platformInvoice.create({
            data: {
              number, consoleMade, workspaceId: old.workspaceId, opensPeriodStart: old.opensPeriodStart, closesPeriodId: old.closesPeriodId, status: old.status === "DRAFT" ? "DRAFT" : "OPEN",
              subtotalCents: old.subtotalCents, discountCents: old.discountCents, creditCents: old.creditCents, vatRateBps: old.vatRateBps, vatCents: old.vatCents, totalCents: old.totalCents,
              issuedAt: now, dueAt: p.dueAt ? new Date(p.dueAt) : old.dueAt, nextAttemptAt: consoleMade ? null : old.nextAttemptAt,
              taxDetails: await taxDetailsSnapshot(tx, old.workspaceId),
              lines: { create: old.lines.map((l) => { const { id: _drop, invoiceId: _drop2, ...rest } = l; void _drop; void _drop2; return rest; }) },
            },
            select: { id: true },
          });
          await tx.seatCharge.updateMany({ where: { invoiceId: old.id }, data: { invoiceId: fresh.id } });
          await tx.creditNote.updateMany({ where: { appliedToInvoiceId: old.id }, data: { appliedToInvoiceId: fresh.id } });
          const result: Result = { voidedId: old.id, newId: fresh.id, newNumber: number };
          const auditId = await audit(tx, admin, { workspaceId: old.workspaceId, action: ACTION, targetType: "PlatformInvoice", targetId: old.id, reason: p.reason, requestId: p.requestId, extra: { oldNumber: old.number }, result });
          return { ...result, auditId };
        }, TX);
        return done(r);
      } catch (e) {
        const clash = e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
        if (!clash || attempt >= 4) throw e;
      }
    }
  });

export const adminVoidCreditNote = moneyClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const c = await tx.creditNote.findUnique({ where: { id: p.id }, select: { status: true, workspaceId: true, amountCents: true } });
      if (!c) throw new AdminError("NOT_FOUND", "No such credit note");
      if (c.status === "VOID") return { changed: false, auditId: null };
      if (c.status !== "OPEN") throw new AdminError("CONFLICT", "It has been applied to an invoice");
      const r = await tx.creditNote.updateMany({ where: { id: p.id, status: "OPEN" }, data: { status: "VOID" } });
      if (!r.count) throw new AdminError("CONFLICT", "It was applied meanwhile");
      const auditId = await audit(tx, admin, { workspaceId: c.workspaceId, action: "admin.credit_note.void", targetType: "CreditNote", targetId: p.id, reason: p.reason, extra: { amountCents: c.amountCents } });
      return { changed: true, auditId };
    }, TX));
  });

/**
 * Undoes an offsite payment marked by mistake. Fee invoices go back to OPEN.
 * A platform invoice only when it was made in the console: a renewal's
 * period has started, so fix that with a credit note instead.
 */
export const adminVoidOffsitePayment = moneyClient
  .schema(z.object({ offsitePaymentId: id, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const off = await prisma.offsitePayment.findUnique({
      where: { id: p.offsitePaymentId },
      select: { id: true, workspaceId: true, invoiceId: true, platformInvoiceId: true, voidedAt: true, invoice: { select: { number: true } }, platformInvoice: { select: { number: true, consoleMade: true, issuedAt: true } } },
    });
    if (!off) throw new AdminError("NOT_FOUND", "No such offsite payment");
    assertConfirm(p.confirm, off.invoice?.number ?? off.platformInvoice?.number ?? "");
    if (off.voidedAt) return done({ invoiceStatus: null, auditId: null });
    if (off.invoiceId) {
      const r = await fees.voidOffsitePayment({ userId: admin.userId, ...NXA }, off.workspaceId, { offsitePaymentId: off.id, reason: p.reason });
      const auditId = await prisma.$transaction((tx) => audit(tx, admin, { workspaceId: off.workspaceId, action: "admin.offsite.void", targetType: "OffsitePayment", targetId: off.id, reason: p.reason, extra: { invoiceId: off.invoiceId } }));
      return done({ invoiceStatus: r.invoiceStatus, auditId });
    }
    if (!off.platformInvoice?.consoleMade) throw new AdminError("CONFLICT", "That renewal opened a billing period; issue a credit note instead");
    await assertPeriodOpen(prisma, off.platformInvoice.issuedAt);
    return done(await prisma.$transaction(async (tx) => {
      await tx.offsitePayment.update({ where: { id: off.id }, data: { voidedAt: new Date(), voidReason: p.reason } });
      await tx.platformInvoice.update({ where: { id: off.platformInvoiceId! }, data: { status: "OPEN", paidAt: null, paidVia: null } });
      const auditId = await audit(tx, admin, { workspaceId: off.workspaceId, action: "admin.offsite.void", targetType: "OffsitePayment", targetId: off.id, reason: p.reason, extra: { platformInvoiceId: off.platformInvoiceId } });
      return { invoiceStatus: "OPEN" as const, auditId };
    }, TX));
  });

export const adminSendPlatformInvoice = moneyClient
  .schema(z.object({ id, to: z.string().trim().toLowerCase().email().max(254).optional(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const inv = await prisma.platformInvoice.findUnique({ where: { id: p.id }, select: { id: true, number: true, status: true, totalCents: true, dueAt: true, workspaceId: true, workspace: { select: { name: true, timezone: true } } } });
    if (!inv) throw new AdminError("NOT_FOUND", "No such invoice");
    if (inv.status === "DRAFT" || inv.status === "VOID") throw new AdminError("CONFLICT", `It is ${inv.status}; issue it first`);
    const now = new Date();
    const data = { workspaceName: inv.workspace.name, invoiceNumber: inv.number, totalCents: inv.totalCents, dueOn: dayLabel(inv.dueAt, inv.workspace.timezone) };
    const event = `${inv.id}:admin:${now.getTime()}`;
    const r = await prisma.$transaction(async (tx) => {
      let keys: string[];
      if (p.to) {
        const key = `billing:invoice:${event}:to`;
        await enqueueEmail(tx, { key, template: "billing:invoice", to: p.to, userId: null, workspaceId: inv.workspaceId, category: "BILLING", priority: "BILLING", data });
        keys = [key];
      } else {
        await queueBillingEmail(tx, { workspaceId: inv.workspaceId, template: "invoice", event, data });
        keys = (await tx.outboundEmail.findMany({ where: { idempotencyKey: { startsWith: `billing:invoice:${event}:` } }, select: { idempotencyKey: true } })).map((k) => k.idempotencyKey);
      }
      const first = await tx.outboundEmail.findFirst({ where: { idempotencyKey: { in: keys } }, select: { id: true } });
      const auditId = await audit(tx, admin, { workspaceId: inv.workspaceId, action: "admin.platform_invoice.send", targetType: "PlatformInvoice", targetId: inv.id, reason: p.reason, extra: { recipients: keys.length, toGiven: !!p.to } });
      return { keys, emailId: first?.id ?? null, auditId };
    }, TX);
    await sendQueuedNow(r.keys);
    return done({ emailId: r.emailId, recipients: r.keys.length, auditId: r.auditId });
  });

/* ------------------------------------------------------------------------- */
/* 4.3 Fee invoices                                                          */
/* ------------------------------------------------------------------------- */

export const adminVoidFeeInvoice = moneyClient
  .schema(z.object({ id, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const inv = await prisma.invoice.findUnique({ where: { id: p.id }, select: { number: true, workspaceId: true, status: true } });
    if (!inv) throw new AdminError("NOT_FOUND", "No such invoice");
    assertConfirm(p.confirm, inv.number);
    if (inv.status === "VOID") return done({ changed: false, auditId: null });
    if (inv.status === "DRAFT") {
      return done(await prisma.$transaction(async (tx) => {
        await tx.invoice.update({ where: { id: p.id }, data: { status: "VOID" } });
        const auditId = await audit(tx, admin, { workspaceId: inv.workspaceId, action: "admin.fee_invoice.void", targetType: "Invoice", targetId: p.id, reason: p.reason, extra: { number: inv.number } });
        return { changed: true, auditId };
      }, TX));
    }
    await fees.voidInvoice({ userId: admin.userId, ...NXA }, inv.workspaceId, { invoiceId: p.id, reason: p.reason });
    const auditId = await prisma.$transaction((tx) => audit(tx, admin, { workspaceId: inv.workspaceId, action: "admin.fee_invoice.void", targetType: "Invoice", targetId: p.id, reason: p.reason, extra: { number: inv.number } }));
    return done({ changed: true, auditId });
  });

export const adminAdjustFeeInvoice = moneyClient
  .schema(z.object({
    id,
    lines: z.array(z.object({ description: z.string().trim().min(1).max(200), quantity: z.number().int().min(1).max(10_000), unitAmountCents: cents })).min(1).max(50).optional(),
    dueAt: isoDate.optional(),
    reason,
  }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.findUnique({ where: { id: p.id }, select: { id: true, workspaceId: true, status: true, dueAt: true, totalCents: true, discountCents: true, lockedUntil: true, lines: true } });
      if (!inv) throw new AdminError("NOT_FOUND", "No such invoice");
      if (inv.status !== "DRAFT" && inv.status !== "OPEN") throw new AdminError("CONFLICT", `It is ${inv.status}`);
      if (inv.lockedUntil && inv.lockedUntil > new Date()) throw new AdminError("CONFLICT", "A payment for it is in progress");
      if (await tx.offsitePayment.count({ where: { invoiceId: inv.id, voidedAt: null } })) throw new AdminError("CONFLICT", "It has an offsite payment");
      const before = { dueAt: inv.dueAt.toISOString(), totalCents: inv.totalCents, lines: inv.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitAmountCents: l.unitAmountCents })) };
      let totalCents = inv.totalCents;
      if (p.lines) {
        // The discount lines stay; the rest are replaced.
        const discountLines = inv.lines.filter((l) => l.discountCodeId);
        const t = feeInvoiceTotals(p.lines, inv.discountCents);
        await tx.invoiceLine.deleteMany({ where: { invoiceId: inv.id, discountCodeId: null } });
        await tx.invoiceLine.createMany({ data: p.lines.map((l) => ({ invoiceId: inv.id, description: l.description, quantity: l.quantity, unitAmountCents: l.unitAmountCents, amountCents: l.quantity * l.unitAmountCents })) });
        if (t.discountCents !== inv.discountCents && discountLines.length) {
          // A discount larger than the new subtotal is capped at it.
          await tx.invoiceLine.updateMany({ where: { id: { in: discountLines.map((l) => l.id) } }, data: {} });
        }
        await tx.invoice.update({ where: { id: inv.id }, data: { subtotalCents: t.subtotalCents, discountCents: t.discountCents, totalCents: t.totalCents } });
        totalCents = t.totalCents;
      }
      if (p.dueAt) await tx.invoice.update({ where: { id: inv.id }, data: { dueAt: new Date(p.dueAt) } });
      const after = { dueAt: p.dueAt ?? before.dueAt, totalCents, lines: p.lines ?? before.lines };
      const auditId = await audit(tx, admin, { workspaceId: inv.workspaceId, action: "admin.fee_invoice.adjust", targetType: "Invoice", targetId: inv.id, reason: p.reason, before, after });
      return { totalCents, before, after, auditId };
    }, TX));
  });

export const adminMarkFeeInvoicePaidOffsite = moneyClient
  .schema(z.object({ id, method: z.enum(["CASH", "EFT", "OTHER"]), amountCents: z.number().int().positive(), receivedOn: isoDate, reference: z.string().max(120).nullable().optional(), reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const inv = await prisma.invoice.findUnique({ where: { id: p.id }, select: { number: true, workspaceId: true } });
    if (!inv) throw new AdminError("NOT_FOUND", "No such invoice");
    assertConfirm(p.confirm, inv.number);
    const r = await fees.markInvoicePaidOffsite({ userId: admin.userId, ...NXA }, inv.workspaceId, { invoiceId: p.id, method: p.method, amountCents: p.amountCents, receivedOn: p.receivedOn, reference: p.reference, note: p.reason });
    const auditId = await prisma.$transaction((tx) => audit(tx, admin, { workspaceId: inv.workspaceId, action: "admin.fee_invoice.mark_paid_offsite", targetType: "Invoice", targetId: p.id, reason: p.reason, extra: { amountCents: p.amountCents, method: p.method } }));
    return done({ status: r.status, auditId });
  });

/* ------------------------------------------------------------------------- */
/* 4.5 Payouts                                                               */
/* ------------------------------------------------------------------------- */

export const adminHoldPayoutAccount = moneyClient
  .schema(z.object({ payoutAccountId: id, until: isoDate.nullable().optional(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const now = new Date();
    const until = p.until ? new Date(p.until) : null;
    if (until && until <= now) throw new AdminError("INVALID", "`until` must be in the future");
    return done(await prisma.$transaction(async (tx) => {
      const a = await tx.payoutAccount.findUnique({ where: { id: p.payoutAccountId }, select: { workspaceId: true, holdAt: true, holdUntil: true } });
      if (!a) throw new AdminError("NOT_FOUND", "No such payout account");
      const held = !!a.holdAt && (!a.holdUntil || a.holdUntil > now);
      if (held && (a.holdUntil?.getTime() ?? null) === (until?.getTime() ?? null)) return { changed: false, auditId: null };
      await tx.payoutAccount.update({ where: { id: p.payoutAccountId }, data: { holdAt: held ? a.holdAt : now, holdUntil: until, holdReason: p.reason } });
      const auditId = await audit(tx, admin, { workspaceId: a.workspaceId, action: "admin.payout.hold", targetType: "PayoutAccount", targetId: p.payoutAccountId, reason: p.reason, before: { held, until: a.holdUntil }, after: { until: until?.toISOString() ?? null } });
      return { changed: true, auditId };
    }, TX));
  });

export const adminReleasePayoutAccount = moneyClient
  .schema(z.object({ payoutAccountId: id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const a = await tx.payoutAccount.findUnique({ where: { id: p.payoutAccountId }, select: { workspaceId: true, holdAt: true, holdReason: true } });
      if (!a) throw new AdminError("NOT_FOUND", "No such payout account");
      if (!a.holdAt) return { changed: false, auditId: null };
      await tx.payoutAccount.update({ where: { id: p.payoutAccountId }, data: { holdAt: null, holdUntil: null, holdReason: null } });
      const auditId = await audit(tx, admin, { workspaceId: a.workspaceId, action: "admin.payout.release", targetType: "PayoutAccount", targetId: p.payoutAccountId, reason: p.reason, before: { holdAt: a.holdAt, reason: a.holdReason } });
      return { changed: true, auditId };
    }, TX));
  });

/* ------------------------------------------------------------------------- */
/* 4.6 Pricing                                                               */
/* ------------------------------------------------------------------------- */

export const adminAddTierPrice = pricingClient
  .schema(z.object({ key: z.enum(["CORE", "PLUS", "PRO"]), priceCents: z.number().int().positive().max(10_000_000), aiMarksPerStudent: z.number().int().min(0).max(100_000), name: z.string().trim().min(1).max(40).optional(), activeFrom: isoDate, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    assertConfirm(p.confirm, tierPriceConfirmToken(p.key, p.priceCents));
    const activeFrom = new Date(p.activeFrom);
    return done(await prisma.$transaction(async (tx) => {
      const latest = await tx.tier.findFirst({ where: { key: p.key }, orderBy: { activeFrom: "desc" } });
      const problem = tierAddProblem({ activeFrom, currentFrom: latest?.activeFrom ?? null, priceCents: p.priceCents });
      if (problem) throw new AdminError("INVALID", problem);
      const row = await tx.tier.create({ data: { key: p.key, rank: latest?.rank ?? { CORE: 1, PLUS: 2, PRO: 3 }[p.key], name: p.name ?? latest?.name ?? p.key, priceCents: p.priceCents, aiMarksPerStudent: p.aiMarksPerStudent, activeFrom }, select: { id: true } });
      // The row it replaces ends when this one starts. Only activeTo on that one row changes; its price never does.
      if (latest && (!latest.activeTo || latest.activeTo > activeFrom)) await tx.tier.update({ where: { id: latest.id }, data: { activeTo: activeFrom } });
      const auditId = await audit(tx, admin, { action: "admin.tier.add", targetType: "Tier", targetId: row.id, reason: p.reason, before: latest ? { id: latest.id, priceCents: latest.priceCents, activeTo: latest.activeTo } : null, after: { key: p.key, priceCents: p.priceCents, aiMarksPerStudent: p.aiMarksPerStudent, activeFrom: activeFrom.toISOString() } });
      return { id: row.id, closedId: latest?.id ?? null, auditId };
    }, TX));
  });

/**
 * Nexa's cap on a workspace meter (contracts/admin.md 8.3): while it lasts it
 * alone applies, overriding the workspace's own. `until` ends it; null
 * removes it now. AI_SPEND_CENTS is rand cents per billing period.
 */
export const adminSetUsageCap = moneyClient
  .schema(z.object({
    workspaceId: id, meter: z.enum(["ACTIVE_STUDENTS", "AI_MARKS", "LIVE_ROOM_MINUTES", "STORAGE_MB", "API_REQUESTS", "AI_SPEND_CENTS"]),
    limitQuantity: z.number().int().min(0).max(10_000_000).nullable(), hardStop: z.boolean().optional(), until: isoDate.nullable().optional(), reason,
  }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const until = p.until ? new Date(p.until) : null;
    if (until && until <= new Date()) throw new AdminError("INVALID", "`until` has passed");
    return done(await prisma.$transaction(async (tx) => {
      const key = { workspaceId_meter_source: { workspaceId: p.workspaceId, meter: p.meter, source: "ADMIN" as const } } as Prisma.UsageCapWhereUniqueInput;
      const row = await tx.usageCap.findUnique({ where: key, select: { limitQuantity: true, hardStop: true, until: true } });
      const cur = row ? { limitQuantity: row.limitQuantity, hardStop: row.hardStop, until: row.until?.toISOString() ?? null } : null;
      if (p.limitQuantity === null) {
        if (!cur) return { changed: false, auditId: null };
        await tx.usageCap.delete({ where: key });
      } else {
        const hardStop = p.hardStop ?? cur?.hardStop ?? true;
        const nextUntil = p.until !== undefined ? until : (row?.until ?? null);
        if (cur && cur.limitQuantity === p.limitQuantity && cur.hardStop === hardStop && (cur.until ?? null) === (nextUntil?.toISOString() ?? null)) return { changed: false, auditId: null };
        const data = { limitQuantity: p.limitQuantity, hardStop, until: nextUntil, notifiedLevel: 0, notifiedPeriodStart: null };
        await tx.usageCap.upsert({ where: key, create: { workspaceId: p.workspaceId, meter: p.meter, source: "ADMIN", ...data }, update: data });
      }
      const auditId = await audit(tx, admin, { workspaceId: p.workspaceId, action: "admin.usage_cap.set", targetType: "Workspace", targetId: p.workspaceId, reason: p.reason, before: cur, after: p.limitQuantity === null ? null : { meter: p.meter, limitQuantity: p.limitQuantity, hardStop: p.hardStop ?? cur?.hardStop ?? true, until: p.until !== undefined ? (until?.toISOString() ?? null) : (cur?.until ?? null) } });
      return { changed: true, auditId };
    }, TX));
  });

/* ------------------------------------------------------------------------- */
/* 4.7 Provider events                                                       */
/* ------------------------------------------------------------------------- */

export const adminRetryProviderEvent = moneyClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const e = await prisma.paymentEvent.findUnique({ where: { id: p.id }, select: { status: true } });
    if (!e) throw new AdminError("NOT_FOUND", "No such event");
    if (e.status !== "FAILED" && e.status !== "RECEIVED") throw new AdminError("CONFLICT", `It is ${e.status}`);
    const outcome = await handleStoredPaymentEvent(p.id);
    const auditId = await prisma.$transaction((tx) => audit(tx, admin, { action: "admin.provider_event.retry", targetType: "PaymentEvent", targetId: p.id, reason: p.reason, extra: { outcome } }));
    return done({ changed: true, outcome, auditId });
  });
