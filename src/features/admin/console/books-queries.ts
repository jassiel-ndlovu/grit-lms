/**
 * The books, read side (docs/revamp/contracts/admin.md 8.5 to 8.8). Server
 * only. Every query needs admin.console; `...For` variants take a `max` so
 * the CSV route can reuse them.
 */

import "server-only";

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";

import { addMonths, invoiceNumberGaps, jhbMonth, monthEnd, monthStart, periodIsClosed } from "./books-core";
import { aging, revenueMetrics } from "./books-data";
import { iso, requireAdmin } from "./client";
import { AdminError, decodeCursor, pageLimit, pageOf } from "./core";

/* ------------------------------------------------------------------------- */
/* 8.5 Settlement reconciliation                                             */
/* ------------------------------------------------------------------------- */

export type ReconciliationFilter = { status?: "OPEN" | "RESOLVED"; kind?: string; from?: string; to?: string };
export type ReconciliationItemRow = {
  id: string; day: string; kind: string; reference: string; paymentId: string | null; refundId: string | null;
  localCents: number | null; providerCents: number | null; detail: unknown; status: string;
  resolvedById: string | null; resolvedAt: string | null; resolutionNote: string | null; createdAt: string;
};

const KINDS = new Set(["MISSING_LOCAL", "MISSING_PROVIDER", "AMOUNT_MISMATCH", "STATUS_MISMATCH", "FEE_MISMATCH", "REFUND_MISMATCH"]);

export async function listReconciliationItemsFor(f: ReconciliationFilter & { cursor?: string; limit?: number }, opts: { max?: number } = {}) {
  const take = opts.max ?? pageLimit(f.limit);
  const c = decodeCursor(f.cursor);
  const where: Prisma.ReconciliationItemWhereInput = {
    ...(f.status ? { status: f.status } : {}),
    ...(f.kind && KINDS.has(f.kind) ? { kind: f.kind as "MISSING_LOCAL" } : {}),
    ...(f.from || f.to ? { day: { ...(f.from ? { gte: new Date(`${f.from.slice(0, 10)}T00:00:00Z`) } : {}), ...(f.to ? { lte: new Date(`${f.to.slice(0, 10)}T00:00:00Z`) } : {}) } } : {}),
  };
  const rows = await prisma.reconciliationItem.findMany({
    where: { AND: [where, c ? { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] } : {}] },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
  });
  const page = pageOf(rows, take, (r) => r.createdAt);
  return {
    nextCursor: page.nextCursor,
    rows: page.rows.map((r): ReconciliationItemRow => ({
      id: r.id, day: r.day.toISOString().slice(0, 10), kind: r.kind, reference: r.reference, paymentId: r.paymentId, refundId: r.refundId,
      localCents: r.localCents, providerCents: r.providerCents, detail: r.detail, status: r.status,
      resolvedById: r.resolvedById, resolvedAt: iso(r.resolvedAt), resolutionNote: r.resolutionNote, createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function adminListReconciliationItems(f: ReconciliationFilter & { cursor?: string; limit?: number } = {}) {
  await requireAdmin();
  return listReconciliationItemsFor(f);
}

/* ------------------------------------------------------------------------- */
/* 8.6 Revenue                                                               */
/* ------------------------------------------------------------------------- */

export async function revenueFor(input: { months?: number } = {}) {
  const months = Math.min(Math.max(Math.trunc(input.months ?? 12), 1), 36);
  return revenueMetrics(months);
}

/** MRR, its movements, NRR and gross churn per month, oldest first. */
export async function adminRevenueMetrics(input: { months?: number } = {}) {
  await requireAdmin();
  return revenueFor(input);
}

export async function agingFor(input: { kind?: "platform" | "fees"; asOf?: string } = {}) {
  const asOf = input.asOf ? new Date(input.asOf) : new Date();
  if (Number.isNaN(asOf.getTime())) throw new AdminError("INVALID", "asOf must be a date");
  const r = await aging(input.kind === "fees" ? "fees" : "platform", asOf);
  return { ...r, asOf: r.asOf.toISOString(), rows: r.rows.map((x) => ({ ...x, dueAt: x.dueAt.toISOString() })) };
}

/** Unpaid invoices by days past due: 0-30, 31-60, 61-90, 90+. */
export async function adminAging(input: { kind?: "platform" | "fees"; asOf?: string } = {}) {
  await requireAdmin();
  return agingFor(input);
}

/* ------------------------------------------------------------------------- */
/* 8.7 Closed periods                                                        */
/* ------------------------------------------------------------------------- */

export type PeriodRow = {
  month: string; closed: boolean; closedAt: string | null; closedBy: string | null; reopenedAt: string | null; reopenReason: string | null;
  invoices: number; totalCents: number; creditNotesCents: number; drafts: number;
};

/** Every month of the year up to now, with Nexa's invoices and credit notes in it. */
export async function adminListPeriods(input: { year?: number } = {}): Promise<PeriodRow[]> {
  await requireAdmin();
  const now = new Date();
  const year = input.year ?? Number(jhbMonth(now).slice(0, 4));
  if (!Number.isInteger(year) || year < 2020 || year > 2100) throw new AdminError("INVALID", "No such year");
  const first = `${year}-01`;
  const months: string[] = [];
  for (let m = first; m.startsWith(String(year)) && monthStart(m) <= now; m = addMonths(m, 1)) months.push(m);
  if (!months.length) return [];
  const from = monthStart(first);
  const to = monthEnd(months[months.length - 1]);
  const [periods, invoices, notes] = await Promise.all([
    prisma.accountingPeriod.findMany({ where: { month: { in: months } } }),
    prisma.platformInvoice.findMany({ where: { issuedAt: { gte: from, lt: to }, status: { not: "VOID" } }, select: { issuedAt: true, status: true, totalCents: true } }),
    prisma.creditNote.findMany({ where: { createdAt: { gte: from, lt: to }, status: { not: "VOID" } }, select: { createdAt: true, amountCents: true } }),
  ]);
  const names = new Map((await prisma.user.findMany({ where: { id: { in: periods.map((p) => p.closedById) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return months.map((m) => {
    const p = periods.find((x) => x.month === m);
    const inv = invoices.filter((i) => jhbMonth(i.issuedAt) === m);
    return {
      month: m, closed: periodIsClosed(p), closedAt: iso(p?.closedAt), closedBy: p ? (names.get(p.closedById) ?? p.closedById) : null,
      reopenedAt: iso(p?.reopenedAt), reopenReason: p?.reopenReason ?? null,
      invoices: inv.filter((i) => i.status !== "DRAFT").length,
      totalCents: inv.filter((i) => i.status !== "DRAFT").reduce((a, i) => a + i.totalCents, 0),
      creditNotesCents: notes.filter((n) => jhbMonth(n.createdAt) === m).reduce((a, n) => a + n.amountCents, 0),
      drafts: inv.filter((i) => i.status === "DRAFT").length,
    };
  });
}

/* ------------------------------------------------------------------------- */
/* 8.8 VAT                                                                   */
/* ------------------------------------------------------------------------- */

export async function adminGetTaxSettings() {
  await requireAdmin();
  return taxSettings();
}

export async function taxSettings() {
  const c = await prisma.billingConfig.findUnique({ where: { id: "singleton" }, select: { vatRegistered: true, vatNumber: true, vatRateBps: true, vatEffectiveFrom: true, legalName: true, address: true } });
  return {
    vatRegistered: c?.vatRegistered ?? false, vatNumber: c?.vatNumber ?? null, vatRateBps: c?.vatRateBps ?? 1500,
    vatEffectiveFrom: c?.vatEffectiveFrom ? c.vatEffectiveFrom.toISOString().slice(0, 10) : null,
    legalName: c?.legalName ?? null, address: c?.address ?? null,
  };
}

/** The year's NX- numbers: first, last, how many, and any missing. Void invoices keep their numbers. */
export async function adminInvoiceNumberGaps(input: { year: number }) {
  await requireAdmin();
  if (!Number.isInteger(input.year) || input.year < 2020 || input.year > 2100) throw new AdminError("INVALID", "No such year");
  const rows = await prisma.platformInvoice.findMany({ where: { number: { startsWith: `NX-${input.year}-` } }, select: { number: true } });
  return invoiceNumberGaps(input.year, rows.map((r) => r.number));
}
