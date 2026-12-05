"use server";

/**
 * The books, write side (docs/revamp/contracts/admin.md 8.5 to 8.8). Each
 * takes a reason, writes one AuditLog row and returns `auditId`.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";

import { addMonths, dayBounds, isMonth, jhbDay, jhbMonth, monthEnd, monthStart, periodCloseProblem, periodIsClosed, vatConfirmToken } from "./books-core";
import { reconcileSettlementDay, snapshotRevenue } from "./books-data";
import { taxSettings } from "./books-queries";
import { type Admin, audit, confirm, id, moneyClient, pricingClient, reason, staffClient, TX } from "./client";
import { AdminError, assertConfirm } from "./core";

const month = z.string().refine(isMonth, "Must be YYYY-MM");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Must be YYYY-MM-DD");
const text = (max: number) => z.string().trim().max(max);

function done<T>(r: T): T {
  revalidatePath("/dashboard/admin", "layout");
  return r;
}

const adminOf = (ctx: unknown) => (ctx as { admin: Admin }).admin;

/* ------------------------------------------------------------------------- */
/* 8.5 Settlement reconciliation                                             */
/* ------------------------------------------------------------------------- */

export const adminResolveReconciliationItem = moneyClient
  .schema(z.object({ id, note: text(1000).min(3), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      const r = await tx.reconciliationItem.updateMany({ where: { id: p.id, status: "OPEN" }, data: { status: "RESOLVED", resolvedById: admin.userId, resolvedAt: new Date(), resolutionNote: p.note } });
      if (!r.count) {
        if (!(await tx.reconciliationItem.count({ where: { id: p.id } }))) throw new AdminError("NOT_FOUND", "No such item");
        return { changed: false, auditId: null };
      }
      const auditId = await audit(tx, admin, { action: "admin.reconciliation.resolve", targetType: "ReconciliationItem", targetId: p.id, reason: p.reason, extra: { note: p.note } });
      return { changed: true, auditId };
    }, TX));
  });

export const adminReopenReconciliationItem = moneyClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      const r = await tx.reconciliationItem.updateMany({ where: { id: p.id, status: "RESOLVED" }, data: { status: "OPEN", resolvedById: null, resolvedAt: null, resolutionNote: null } });
      if (!r.count) {
        if (!(await tx.reconciliationItem.count({ where: { id: p.id } }))) throw new AdminError("NOT_FOUND", "No such item");
        return { changed: false, auditId: null };
      }
      const auditId = await audit(tx, admin, { action: "admin.reconciliation.reopen", targetType: "ReconciliationItem", targetId: p.id, reason: p.reason });
      return { changed: true, auditId };
    }, TX));
  });

/** Runs the settlement check for one ended day now. Safe to repeat. */
export const adminRunReconciliation = moneyClient
  .schema(z.object({ day, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    let b;
    try {
      b = dayBounds(p.day);
    } catch {
      throw new AdminError("INVALID", "No such day");
    }
    if (b.end > new Date()) throw new AdminError("INVALID", "That day hasn't ended yet");
    const r = await reconcileSettlementDay(p.day);
    const auditId = await prisma.$transaction((tx) => audit(tx, admin, { action: "admin.reconciliation.run", targetType: "ReconciliationDay", targetId: p.day, reason: p.reason, extra: r }));
    return done({ ...r, auditId });
  });

/* ------------------------------------------------------------------------- */
/* 8.6 Revenue                                                               */
/* ------------------------------------------------------------------------- */

/**
 * Freezes the revenue of ended months that have no snapshot yet, from
 * their paid invoices. Months already frozen are left alone. The nightly
 * job freezes each new month itself; this is for the months before it ran.
 */
export const adminBackfillRevenue = staffClient
  .schema(z.object({ from: month, to: month, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    if (p.from > p.to) throw new AdminError("INVALID", "`from` is after `to`");
    const now = new Date();
    const last = addMonths(jhbMonth(now), -1);
    const months: string[] = [];
    for (let m = p.from; m <= p.to && m <= last; m = addMonths(m, 1)) months.push(m);
    if (months.length > 36) throw new AdminError("INVALID", "At most 36 months at a time");
    let rows = 0;
    const frozen: string[] = [];
    for (const m of months) {
      const n = await snapshotRevenue(m, now);
      if (n) frozen.push(m);
      rows += n;
    }
    const auditId = await prisma.$transaction((tx) => audit(tx, admin, { action: "admin.revenue.backfill", targetType: "RevenueSnapshot", targetId: `${p.from}..${p.to}`, reason: p.reason, extra: { months: frozen, rows } }));
    return done({ months: frozen, rows, auditId });
  });

/* ------------------------------------------------------------------------- */
/* 8.7 Closed periods                                                        */
/* ------------------------------------------------------------------------- */

export const adminClosePeriod = pricingClient
  .schema(z.object({ month, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    assertConfirm(p.confirm, p.month);
    return done(await prisma.$transaction(async (tx) => {
      const existing = await tx.accountingPeriod.findUnique({ where: { month: p.month } });
      if (periodIsClosed(existing)) return { changed: false, auditId: null };
      const drafts = await tx.platformInvoice.count({ where: { status: "DRAFT", issuedAt: { gte: monthStart(p.month), lt: monthEnd(p.month) } } });
      const problem = periodCloseProblem({ month: p.month, now: new Date(), drafts });
      if (problem === "NOT_ENDED") throw new AdminError("CONFLICT", `${p.month} hasn't ended yet`);
      if (problem === "HAS_DRAFTS") throw new AdminError("CONFLICT", `${p.month} has ${drafts} draft invoice${drafts === 1 ? "" : "s"}; issue or delete them first`);
      const now = new Date();
      await tx.accountingPeriod.upsert({
        where: { month: p.month },
        create: { month: p.month, closedAt: now, closedById: admin.userId },
        update: { closedAt: now, closedById: admin.userId },
      });
      const auditId = await audit(tx, admin, { action: "admin.period.close", targetType: "AccountingPeriod", targetId: p.month, reason: p.reason, extra: { reclosed: !!existing } });
      return { changed: true, auditId };
    }, TX));
  });

/** Super admins only. The month stays reopened until it is closed again. */
export const adminReopenPeriod = staffClient
  .schema(z.object({ month, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    assertConfirm(p.confirm, p.month);
    return done(await prisma.$transaction(async (tx) => {
      const existing = await tx.accountingPeriod.findUnique({ where: { month: p.month } });
      if (!periodIsClosed(existing)) return { changed: false, auditId: null };
      await tx.accountingPeriod.update({ where: { month: p.month }, data: { reopenedAt: new Date(), reopenedById: admin.userId, reopenReason: p.reason } });
      const auditId = await audit(tx, admin, { action: "admin.period.reopen", targetType: "AccountingPeriod", targetId: p.month, reason: p.reason });
      return { changed: true, auditId };
    }, TX));
  });

/* ------------------------------------------------------------------------- */
/* 8.8 VAT and tax invoices                                                  */
/* ------------------------------------------------------------------------- */

const vatNumber = z.string().trim().regex(/^4\d{9}$/, "A South African VAT number is 10 digits starting with 4");

/**
 * Nexa's VAT registration, rate and invoice details. A change applies to
 * invoices issued from now on (every invoice keeps the rate it was issued
 * with), so `vatEffectiveFrom` can't be in the future: make the change on
 * the day it takes effect. The confirm token is "VAT <rateBps>" of the rate
 * after the change.
 */
export const adminSetTaxSettings = pricingClient
  .schema(z.object({
    vatRegistered: z.boolean().optional(),
    vatNumber: vatNumber.nullable().optional(),
    vatRateBps: z.number().int().min(0).max(5000).optional(),
    vatEffectiveFrom: day.nullable().optional(),
    legalName: text(200).nullable().optional(),
    address: text(500).nullable().optional(),
    reason, confirm,
  }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    const before = await taxSettings();
    const after = {
      vatRegistered: p.vatRegistered ?? before.vatRegistered,
      vatNumber: p.vatNumber !== undefined ? p.vatNumber : before.vatNumber,
      vatRateBps: p.vatRateBps ?? before.vatRateBps,
      vatEffectiveFrom: p.vatEffectiveFrom !== undefined ? p.vatEffectiveFrom : before.vatEffectiveFrom,
      legalName: p.legalName !== undefined ? (p.legalName || null) : before.legalName,
      address: p.address !== undefined ? (p.address || null) : before.address,
    };
    assertConfirm(p.confirm, vatConfirmToken(after.vatRateBps));
    const vatChanged = after.vatRegistered !== before.vatRegistered || after.vatRateBps !== before.vatRateBps;
    if (vatChanged && p.vatEffectiveFrom === undefined) after.vatEffectiveFrom = jhbDay(new Date());
    if (after.vatEffectiveFrom && after.vatEffectiveFrom > jhbDay(new Date())) throw new AdminError("INVALID", "The change applies from now; make it on the day it takes effect");
    if (after.vatRegistered && (!after.vatNumber || !after.legalName || !after.address)) throw new AdminError("INVALID", "A VAT-registered supplier needs a VAT number, legal name and address on its invoices");
    return done(await prisma.$transaction(async (tx) => {
      const data = {
        vatRegistered: after.vatRegistered, vatNumber: after.vatNumber, vatRateBps: after.vatRateBps,
        vatEffectiveFrom: after.vatEffectiveFrom ? new Date(`${after.vatEffectiveFrom}T00:00:00Z`) : null,
        legalName: after.legalName, address: after.address,
      } satisfies Prisma.BillingConfigUpdateInput;
      await tx.billingConfig.upsert({ where: { id: "singleton" }, create: { id: "singleton", ...data }, update: data });
      const auditId = await audit(tx, admin, { action: "admin.tax.settings", targetType: "BillingConfig", targetId: "singleton", reason: p.reason, before, after });
      return { before, after, auditId };
    }, TX));
  });

/** The customer's details on its tax invoices. Invoices already issued keep the details they had. */
export const adminSetWorkspaceTaxDetails = moneyClient
  .schema(z.object({ workspaceId: id, legalName: text(200).nullable().optional(), address: text(500).nullable().optional(), vatNumber: vatNumber.nullable().optional(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      const sub = await tx.subscription.findUnique({ where: { workspaceId: p.workspaceId }, select: { legalName: true, billingAddress: true, customerVatNumber: true } });
      if (!sub) throw new AdminError("NOT_FOUND", "That workspace has no billing account yet");
      const before = { legalName: sub.legalName, address: sub.billingAddress, vatNumber: sub.customerVatNumber };
      const after = {
        legalName: p.legalName !== undefined ? (p.legalName || null) : before.legalName,
        address: p.address !== undefined ? (p.address || null) : before.address,
        vatNumber: p.vatNumber !== undefined ? p.vatNumber : before.vatNumber,
      };
      if (JSON.stringify(before) === JSON.stringify(after)) return { changed: false, auditId: null };
      await tx.subscription.update({ where: { workspaceId: p.workspaceId }, data: { legalName: after.legalName, billingAddress: after.address, customerVatNumber: after.vatNumber } });
      const auditId = await audit(tx, admin, { workspaceId: p.workspaceId, action: "admin.workspace.tax_details", targetType: "Subscription", targetId: p.workspaceId, reason: p.reason, before, after });
      return { changed: true, auditId };
    }, TX));
  });
