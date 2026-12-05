"use server";

/**
 * Nexa admin billing actions (docs/revamp/contracts/billing.md, section 4).
 * Each needs its admin permission (contracts/admin.md 8.1: admin.money, or
 * admin.refund for refunds and recoveries) and the admin sign-in rules,
 * takes a note or reason, and writes an AuditLog row (./billing-overrides.ts).
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { prisma } from "@/lib/db";

import { moneyClient, refundClient, type Admin } from "./console/client";
import { assertPeriodOpen } from "./console/books-data";
import { gatedAction } from "./console/gated";

import { assertConfirm } from "./console/core";

import * as o from "./billing-overrides";

const note = z.string().trim().min(3).max(500);
const id = z.string().min(1).max(64);
const tier = z.enum(["CORE", "PLUS", "PRO"]);
const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "Must be a date");

type Ctx = { admin: Admin };

/** Console actions are refused while impersonating, so there is never an impersonator. */
function actor(ctx: Ctx): o.Actor {
  return { userId: ctx.admin.userId, impersonatorUserId: null };
}

function done<T>(r: T): T {
  revalidatePath("/dashboard/admin", "layout");
  return r;
}

export const adminExtendTrial = moneyClient
  .schema(z.object({ workspaceId: id, days: z.number().int().min(1).max(90), note }))
  .action(async ({ parsedInput, ctx }) => done(await o.extendTrial(actor(ctx as Ctx), parsedInput)));

export const adminSetComp = moneyClient
  .schema(z.object({ workspaceId: id, until: isoDate.nullable(), note, end: z.boolean().optional() }))
  .action(async ({ parsedInput, ctx }) => done(await o.setComp(actor(ctx as Ctx), parsedInput)));

export const adminOverrideCourseTier = moneyClient
  .schema(z.object({ courseId: id, tierKey: tier.nullable(), until: isoDate.nullable().optional(), note }))
  .action(async ({ parsedInput, ctx }) => done(await o.overrideCourseTier(actor(ctx as Ctx), parsedInput)));

export const adminIssueCreditNote = moneyClient
  .schema(z.object({ workspaceId: id, amountCents: z.number().int().positive().max(100_000_000), reason: note }))
  .action(async ({ parsedInput, ctx }) => done(await o.issueCreditNote(actor(ctx as Ctx), parsedInput)));

export const adminVoidPlatformInvoice = moneyClient
  .schema(z.object({ invoiceId: id, note, confirm: z.string().max(120).optional() }))
  .action(async ({ parsedInput, ctx }) => {
    const a = actor(ctx as Ctx);
    const inv = await prisma.platformInvoice.findUnique({ where: { id: parsedInput.invoiceId }, select: { number: true, issuedAt: true } });
    if (parsedInput.confirm !== undefined) assertConfirm(parsedInput.confirm, inv?.number ?? "");
    if (inv) await assertPeriodOpen(prisma, inv.issuedAt);
    return done(await o.voidPlatformInvoice(a, parsedInput));
  });

export const adminMarkPaidOffsite = moneyClient
  .schema(z.object({
    platformInvoiceId: id,
    method: z.enum(["CASH", "EFT", "OTHER"]),
    amountCents: z.number().int().positive(),
    receivedOn: isoDate,
    reference: z.string().max(120).nullable().optional(),
    note,
  }))
  .action(async ({ parsedInput, ctx }) => done(await o.markPaidOffsite(actor(ctx as Ctx), parsedInput)));

/** Above the refund threshold it needs a second admin (contracts/admin.md 8.1): returns `{ pending, approvalId }` until one approves. `confirm` (the reference) is checked when sent. */
export const adminRefundPayment = refundClient
  .schema(z.object({ paymentId: id, amountCents: z.number().int().positive().optional(), reason: note, confirm: z.string().max(120).optional(), dryRun: z.boolean().optional() }))
  .action(async ({ parsedInput, ctx }) => done(await gatedAction("adminRefundPayment", (ctx as Ctx).admin, parsedInput)));

/** Above the refund threshold it needs a second admin (contracts/admin.md 8.1): returns `{ pending, approvalId }` until one approves. `confirm` (the invoice number) is checked when sent. */
export const adminRefundFeeInvoice = refundClient
  .schema(z.object({ invoiceId: id, amountCents: z.number().int().positive().optional(), reason: note, confirm: z.string().max(120).optional(), dryRun: z.boolean().optional() }))
  .action(async ({ parsedInput, ctx }) => done(await gatedAction("adminRefundFeeInvoice", (ctx as Ctx).admin, parsedInput)));

export const adminWaiveRecovery = refundClient
  .schema(z.object({ recoveryId: id, note }))
  .action(async ({ parsedInput, ctx }) => done(await o.waiveRecovery(actor(ctx as Ctx), parsedInput)));

export const adminHoldRecovery = refundClient
  .schema(z.object({ recoveryId: id, until: isoDate, note }))
  .action(async ({ parsedInput, ctx }) => done(await o.holdRecovery(actor(ctx as Ctx), parsedInput)));

export const adminSettleRecoveryOffsite = refundClient
  .schema(z.object({ recoveryId: id, note }))
  .action(async ({ parsedInput, ctx }) => done(await o.settleRecoveryOffsite(actor(ctx as Ctx), parsedInput)));

export const adminCreateDiscountCode = moneyClient
  .schema(z.object({
    code: z.string().min(3).max(32),
    description: z.string().trim().min(1).max(200),
    kind: z.enum(["PERCENT", "FIXED"]),
    percentBps: z.number().int().min(1).max(10_000).nullable().optional(),
    amountCents: z.number().int().positive().nullable().optional(),
    scope: z.enum(["WORKSPACE_BILL", "TIER", "ADDON"]),
    scopeTierKey: tier.nullable().optional(),
    scopeServiceKey: z.string().max(64).nullable().optional(),
    startsAt: isoDate,
    endsAt: isoDate.nullable().optional(),
    maxRedemptions: z.number().int().positive().nullable().optional(),
    durationPeriods: z.number().int().positive().nullable().optional(),
    workspaceIds: z.array(id).max(500).optional(),
    maxPerWorkspace: z.number().int().positive().nullable().optional(),
  }))
  .action(async ({ parsedInput, ctx }) => done(await o.createDiscountCode(actor(ctx as Ctx), parsedInput)));

export const adminDeactivateDiscountCode = moneyClient
  .schema(z.object({ id, note }))
  .action(async ({ parsedInput, ctx }) => done(await o.deactivateDiscountCode(actor(ctx as Ctx), parsedInput)));
