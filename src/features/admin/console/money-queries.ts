/**
 * Admin console money queries (docs/revamp/contracts/admin.md 4). Each
 * checks `admin.console`; the `...For` variants skip the check for the CSV
 * route, which checks it itself. Server only.
 */

import "server-only";

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";

import { jhbMonth, periodIsClosed } from "./books-core";
import { iso, requireAdmin } from "./client";
import { AdminError, DAY_MS, decodeCursor, lastMonths, mrrSeries, pageLimit, pageOf, reconcileProblems, refundableCents } from "./core";

type Opts = { max?: number };
const date = (s: string | undefined) => (s && !Number.isNaN(Date.parse(s)) ? new Date(s) : undefined);
const range = (from?: string, to?: string) => {
  const f = date(from), t = date(to);
  return f || t ? { ...(f ? { gte: f } : {}), ...(t ? { lte: t } : {}) } : undefined;
};
/** Keyset on (field desc, id desc). */
function after<K extends string>(field: K, cursor: string | undefined) {
  const c = decodeCursor(cursor);
  return c ? { OR: [{ [field]: { lt: c.at } }, { [field]: c.at, id: { lt: c.id } }] } : {};
}

/* ------------------------------------------------------------------------- */
/* 4.1 Discount codes                                                        */
/* ------------------------------------------------------------------------- */

export type DiscountSearch = { q?: string; active?: boolean; scope?: "WORKSPACE_BILL" | "TIER" | "ADDON" | "PARENT_INVOICE"; cursor?: string; limit?: number };

function toDiscountRow(c: Prisma.DiscountCodeGetPayload<object>) {
  return {
    id: c.id, code: c.code, description: c.description, kind: c.kind, percentBps: c.percentBps, amountCents: c.amountCents,
    scope: c.scope, scopeTierKey: c.scopeTierKey, scopeServiceKey: c.scopeServiceKey, issuerWorkspaceId: c.issuerWorkspaceId,
    workspaceIds: c.workspaceIds, maxPerWorkspace: c.maxPerWorkspace,
    startsAt: c.startsAt.toISOString(), endsAt: iso(c.endsAt), maxRedemptions: c.maxRedemptions, redemptionCount: c.redemptionCount,
    durationPeriods: c.durationPeriods, active: c.active, used: c.redemptionCount > 0, createdAt: c.createdAt.toISOString(), confirmToken: c.code,
  };
}

export async function searchDiscountCodesFor(s: DiscountSearch, o: Opts = {}) {
  const limit = o.max ?? pageLimit(s.limit);
  const q = s.q?.trim();
  const where: Prisma.DiscountCodeWhereInput = {
    ...(q ? { OR: [{ code: { contains: q.toUpperCase() } }, { description: { contains: q, mode: "insensitive" } }, { id: q }] } : {}),
    ...(s.active === undefined ? {} : { active: s.active }),
    ...(s.scope ? { scope: s.scope } : {}),
  };
  const rows = await prisma.discountCode.findMany({ where: { AND: [where, after("createdAt", s.cursor)] }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1 });
  const page = pageOf(rows, limit, (r) => r.createdAt);
  return { rows: page.rows.map(toDiscountRow), nextCursor: page.nextCursor };
}

export async function adminSearchDiscountCodes(input: DiscountSearch = {}) {
  await requireAdmin();
  return searchDiscountCodesFor(input);
}

export type RedemptionSearch = { discountCodeId?: string; workspaceId?: string; cursor?: string; limit?: number };

export async function listRedemptionsFor(s: RedemptionSearch, o: Opts = {}) {
  const limit = o.max ?? pageLimit(s.limit);
  const where: Prisma.RedemptionWhereInput = { ...(s.discountCodeId ? { discountCodeId: s.discountCodeId } : {}), ...(s.workspaceId ? { workspaceId: s.workspaceId } : {}) };
  const rows = await prisma.redemption.findMany({
    where: { AND: [where, after("redeemedAt", s.cursor)] }, orderBy: [{ redeemedAt: "desc" }, { id: "desc" }], take: limit + 1,
    include: { discountCode: { select: { code: true } } },
  });
  const page = pageOf(rows, limit, (r) => r.redeemedAt);
  const wsIds = [...new Set(page.rows.map((r) => r.workspaceId).filter((x): x is string => !!x))];
  const codeIds = [...new Set(page.rows.map((r) => r.discountCodeId))];
  const [names, platform, fee] = await Promise.all([
    prisma.workspace.findMany({ where: { id: { in: wsIds } }, select: { id: true, name: true } }),
    prisma.platformInvoiceLine.groupBy({ by: ["discountCodeId", "invoiceId"], where: { discountCodeId: { in: codeIds } }, _sum: { amountCents: true } }),
    prisma.invoiceLine.findMany({ where: { discountCodeId: { in: codeIds } }, select: { discountCodeId: true, amountCents: true, invoice: { select: { workspaceId: true, learnerId: true } } } }),
  ]);
  const wsOfPlatform = new Map((await prisma.platformInvoice.findMany({ where: { id: { in: platform.map((p) => p.invoiceId) } }, select: { id: true, workspaceId: true } })).map((p) => [p.id, p.workspaceId]));
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  return {
    rows: page.rows.map((r) => {
      // The amount the code took off, from the invoice lines that carry it (never recomputed from the code).
      const off = r.learnerId
        ? fee.filter((f) => f.discountCodeId === r.discountCodeId && f.invoice.learnerId === r.learnerId).reduce((s, f) => s + f.amountCents, 0)
        : platform.filter((p) => p.discountCodeId === r.discountCodeId && wsOfPlatform.get(p.invoiceId) === r.workspaceId).reduce((s, p) => s + (p._sum.amountCents ?? 0), 0);
      return {
        id: r.id, discountCodeId: r.discountCodeId, code: r.discountCode.code, workspaceId: r.workspaceId, workspaceName: r.workspaceId ? (nameOf.get(r.workspaceId) ?? null) : null,
        payerUserId: r.payerUserId, learnerId: r.learnerId, redeemedAt: r.redeemedAt.toISOString(), periodsApplied: r.periodsApplied, exhaustedAt: iso(r.exhaustedAt),
        discountedCents: Math.abs(off),
      };
    }),
    nextCursor: page.nextCursor,
  };
}

export async function adminListRedemptions(input: RedemptionSearch = {}) {
  await requireAdmin();
  return listRedemptionsFor(input);
}

export async function adminGetDiscountCode(input: { id: string; cursor?: string; limit?: number }) {
  await requireAdmin();
  const c = await prisma.discountCode.findUnique({ where: { id: input.id } });
  if (!c) throw new AdminError("NOT_FOUND", "No such code");
  return { code: toDiscountRow(c), redemptions: await listRedemptionsFor({ discountCodeId: c.id, cursor: input.cursor, limit: input.limit }) };
}

/* ------------------------------------------------------------------------- */
/* 4.2 Platform invoices                                                     */
/* ------------------------------------------------------------------------- */

type PIStatus = "DRAFT" | "OPEN" | "PAID" | "PAST_DUE" | "VOID" | "UNCOLLECTIBLE";
export type PlatformInvoiceSearch = {
  workspaceId?: string; status?: PIStatus[]; dunningStage?: "NONE" | "DAY0" | "DAY3" | "DAY7" | "LOCKED";
  issuedFrom?: string; issuedTo?: string; overdue?: boolean; cursor?: string; limit?: number;
};

const PI_SELECT = {
  id: true, number: true, consoleMade: true, status: true, subtotalCents: true, discountCents: true, creditCents: true, vatCents: true, totalCents: true,
  issuedAt: true, dueAt: true, paidAt: true, paidVia: true, dunningStage: true, attemptCount: true, nextAttemptAt: true,
  workspace: { select: { id: true, name: true, billingState: true } },
  payments: { where: { status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] } }, select: { amountCents: true } },
  offsitePayments: { where: { voidedAt: null }, select: { amountCents: true } },
} satisfies Prisma.PlatformInvoiceSelect;

function toPlatformInvoiceRow(i: Prisma.PlatformInvoiceGetPayload<{ select: typeof PI_SELECT }>) {
  const paidCents = i.payments.reduce((s, p) => s + p.amountCents, 0) + i.offsitePayments.reduce((s, p) => s + p.amountCents, 0);
  return {
    id: i.id, number: i.number, consoleMade: i.consoleMade, workspace: { id: i.workspace.id, name: i.workspace.name }, status: i.status,
    subtotalCents: i.subtotalCents, discountCents: i.discountCents, creditCents: i.creditCents, vatCents: i.vatCents, totalCents: i.totalCents,
    paidCents, balanceCents: i.status === "VOID" ? 0 : Math.max(0, i.totalCents - paidCents),
    issuedAt: i.issuedAt.toISOString(), dueAt: i.dueAt.toISOString(), paidAt: iso(i.paidAt), paidVia: i.paidVia,
    dunningStage: i.dunningStage, attemptCount: i.attemptCount, nextAttemptAt: iso(i.nextAttemptAt), confirmToken: i.number,
  };
}

export function platformInvoiceWhere(s: PlatformInvoiceSearch, now: Date = new Date()): Prisma.PlatformInvoiceWhereInput {
  return {
    ...(s.workspaceId ? { workspaceId: s.workspaceId } : {}),
    ...(s.status?.length ? { status: { in: s.status } } : {}),
    ...(s.dunningStage ? { dunningStage: s.dunningStage } : {}),
    ...(range(s.issuedFrom, s.issuedTo) ? { issuedAt: range(s.issuedFrom, s.issuedTo) } : {}),
    ...(s.overdue ? { status: { in: ["OPEN", "PAST_DUE"] }, dueAt: { lt: now } } : {}),
  };
}

export async function listPlatformInvoicesFor(s: PlatformInvoiceSearch, o: Opts = {}) {
  const limit = o.max ?? pageLimit(s.limit);
  const rows = await prisma.platformInvoice.findMany({
    where: { AND: [platformInvoiceWhere(s), after("issuedAt", s.cursor)] }, orderBy: [{ issuedAt: "desc" }, { id: "desc" }], take: limit + 1, select: PI_SELECT,
  });
  const page = pageOf(rows, limit, (r) => r.issuedAt);
  return { rows: page.rows.map(toPlatformInvoiceRow), nextCursor: page.nextCursor };
}

export async function adminListPlatformInvoices(input: PlatformInvoiceSearch = {}) {
  await requireAdmin();
  return listPlatformInvoicesFor(input);
}

/**
 * One platform invoice for the console's edit, void and refund dialogs,
 * DRAFT included. `creditNotes` are those applied to it plus the
 * workspace's open ones (which can still be voided); `appliedHere` tells
 * them apart.
 */
export async function adminGetPlatformInvoiceDetail(input: { id: string }) {
  await requireAdmin();
  const i = await prisma.platformInvoice.findUnique({ where: { id: input.id }, select: PI_SELECT });
  if (!i) throw new AdminError("NOT_FOUND", "No such invoice");
  const [lines, offsite, notes, payments, period] = await Promise.all([
    prisma.platformInvoiceLine.findMany({ where: { invoiceId: i.id }, orderBy: { id: "asc" }, select: { id: true, kind: true, description: true, quantity: true, unitPriceCents: true, amountCents: true, discountCodeId: true, courseId: true, tierKey: true } }),
    prisma.offsitePayment.findMany({ where: { platformInvoiceId: i.id }, orderBy: { createdAt: "asc" }, select: { id: true, method: true, amountCents: true, receivedOn: true, reference: true, note: true, voidedAt: true, voidReason: true, createdAt: true } }),
    prisma.creditNote.findMany({ where: { OR: [{ appliedToInvoiceId: i.id }, { workspaceId: i.workspace.id, status: "OPEN" }] }, orderBy: { createdAt: "desc" }, select: { id: true, amountCents: true, status: true, reason: true, appliedToInvoiceId: true, createdAt: true } }),
    prisma.payment.findMany({
      where: { platformInvoiceId: i.id }, orderBy: { createdAt: "asc" },
      select: { id: true, reference: true, status: true, amountCents: true, createdAt: true, paidAt: true, refunds: { select: { id: true, amountCents: true, status: true, createdAt: true } } },
    }),
    prisma.accountingPeriod.findUnique({ where: { month: jhbMonth(i.issuedAt) }, select: { closedAt: true, reopenedAt: true } }),
  ]);
  return {
    ...toPlatformInvoiceRow(i),
    periodClosed: periodIsClosed(period),
    discountCodeId: lines.find((l) => l.kind === "DISCOUNT")?.discountCodeId ?? null,
    lines,
    offsitePayments: offsite.map((o) => ({ ...o, receivedOn: o.receivedOn.toISOString().slice(0, 10), voidedAt: iso(o.voidedAt), createdAt: o.createdAt.toISOString() })),
    creditNotes: notes.map((n) => ({ id: n.id, amountCents: n.amountCents, status: n.status, reason: n.reason, appliedHere: n.appliedToInvoiceId === i.id, createdAt: n.createdAt.toISOString() })),
    payments: payments.map((p) => {
      const refunded = p.refunds.filter((r) => r.status !== "FAILED").reduce((n, r) => n + r.amountCents, 0);
      return {
        id: p.id, reference: p.reference, status: p.status, amountCents: p.amountCents, at: (p.paidAt ?? p.createdAt).toISOString(),
        refundableCents: p.status === "SUCCEEDED" || p.status === "PARTIALLY_REFUNDED" ? p.amountCents - refunded : 0,
        refunds: p.refunds.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
      };
    }),
  };
}

/** Dunning: open and past-due platform invoices by stage, oldest due first. */
export async function dunningQueueFor(s: { stage?: PlatformInvoiceSearch["dunningStage"]; cursor?: string; limit?: number }, o: Opts = {}) {
  const limit = o.max ?? pageLimit(s.limit);
  const c = decodeCursor(s.cursor);
  const rows = await prisma.platformInvoice.findMany({
    where: {
      status: { in: ["OPEN", "PAST_DUE"] }, ...(s.stage ? { dunningStage: s.stage } : { dunningStage: { not: "NONE" } }),
      ...(c ? { OR: [{ dueAt: { gt: c.at } }, { dueAt: c.at, id: { gt: c.id } }] } : {}),
    },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }], take: limit + 1, select: PI_SELECT,
  });
  const page = pageOf(rows, limit, (r) => r.dueAt);
  return {
    rows: page.rows.map((r) => ({ ...toPlatformInvoiceRow(r), workspaceBillingState: r.workspace.billingState, nextStepAt: iso(r.nextAttemptAt) })),
    nextCursor: page.nextCursor,
  };
}

export async function adminDunningQueue(input: { stage?: PlatformInvoiceSearch["dunningStage"]; cursor?: string; limit?: number } = {}) {
  await requireAdmin();
  return dunningQueueFor(input);
}

/* ------------------------------------------------------------------------- */
/* 4.3 Fee invoices                                                          */
/* ------------------------------------------------------------------------- */

type FeeStatus = "DRAFT" | "OPEN" | "PAID" | "VOID" | "REFUNDED" | "PARTIALLY_REFUNDED";
export type FeeInvoiceSearch = {
  workspaceId?: string; status?: FeeStatus[]; studentUserId?: string; payerUserId?: string; payoutAccountId?: string;
  dueFrom?: string; dueTo?: string; overdue?: boolean; cursor?: string; limit?: number;
};

const FEE_SELECT = {
  id: true, number: true, status: true, studentUserId: true, payerUserId: true, payoutAccountId: true,
  subtotalCents: true, discountCents: true, totalCents: true, issuedAt: true, dueAt: true, paidAt: true, paidVia: true,
  workspace: { select: { id: true, name: true } },
  allocations: { select: { refunds: { where: { status: { not: "FAILED" } }, select: { amountCents: true } } } },
} satisfies Prisma.InvoiceSelect;

async function toFeeRows(rows: Array<Prisma.InvoiceGetPayload<{ select: typeof FEE_SELECT }>>) {
  const ids = [...new Set(rows.flatMap((r) => [r.studentUserId, r.payerUserId]).filter((x): x is string => !!x))];
  const names = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u]));
  return rows.map((r) => ({
    id: r.id, number: r.number, workspace: r.workspace, status: r.status,
    student: names.get(r.studentUserId) ?? { id: r.studentUserId, name: "" }, payer: r.payerUserId ? (names.get(r.payerUserId) ?? { id: r.payerUserId, name: "" }) : null,
    payoutAccountId: r.payoutAccountId, subtotalCents: r.subtotalCents, discountCents: r.discountCents, totalCents: r.totalCents,
    refundedCents: r.allocations.flatMap((a) => a.refunds).reduce((s, x) => s + x.amountCents, 0),
    issuedAt: r.issuedAt.toISOString(), dueAt: r.dueAt.toISOString(), paidAt: iso(r.paidAt), paidVia: r.paidVia, confirmToken: r.number,
  }));
}

export async function listFeeInvoicesFor(s: FeeInvoiceSearch, o: Opts = {}, now: Date = new Date()) {
  const limit = o.max ?? pageLimit(s.limit);
  const where: Prisma.InvoiceWhereInput = {
    ...(s.workspaceId ? { workspaceId: s.workspaceId } : {}),
    ...(s.status?.length ? { status: { in: s.status } } : {}),
    ...(s.studentUserId ? { studentUserId: s.studentUserId } : {}),
    ...(s.payerUserId ? { payerUserId: s.payerUserId } : {}),
    ...(s.payoutAccountId ? { payoutAccountId: s.payoutAccountId } : {}),
    ...(range(s.dueFrom, s.dueTo) ? { dueAt: range(s.dueFrom, s.dueTo) } : {}),
    ...(s.overdue ? { status: "OPEN", dueAt: { lt: now } } : {}),
  };
  const rows = await prisma.invoice.findMany({ where: { AND: [where, after("issuedAt", s.cursor)] }, orderBy: [{ issuedAt: "desc" }, { id: "desc" }], take: limit + 1, select: FEE_SELECT });
  const page = pageOf(rows, limit, (r) => r.issuedAt);
  return { rows: await toFeeRows(page.rows), nextCursor: page.nextCursor };
}

export async function adminListFeeInvoices(input: FeeInvoiceSearch = {}) {
  await requireAdmin();
  return listFeeInvoicesFor(input);
}

export async function adminGetFeeInvoice(input: { id: string }) {
  await requireAdmin();
  const r = await prisma.invoice.findUnique({ where: { id: input.id }, select: FEE_SELECT });
  if (!r) throw new AdminError("NOT_FOUND", "No such invoice");
  const { toAuditRow } = await import("./account-queries");
  const [[row], lines, allocations, offsite, auditRows] = await Promise.all([
    toFeeRows([r]),
    prisma.invoiceLine.findMany({ where: { invoiceId: r.id }, select: { id: true, description: true, quantity: true, unitAmountCents: true, amountCents: true, discountCodeId: true, feeScheduleId: true, courseId: true } }),
    prisma.paymentAllocation.findMany({
      where: { invoiceId: r.id },
      select: { id: true, paymentId: true, amountCents: true, shareCents: true, commissionCents: true, feeShareCents: true, payment: { select: { reference: true, status: true } }, refunds: { select: { id: true, amountCents: true, status: true, reason: true, createdAt: true } } },
    }),
    prisma.offsitePayment.findMany({ where: { invoiceId: r.id }, select: { id: true, method: true, amountCents: true, receivedOn: true, reference: true, note: true, markedAs: true, voidedAt: true, voidReason: true, createdAt: true } }),
    prisma.auditLog.findMany({
      where: { targetId: r.id }, orderBy: { at: "desc" }, take: 50,
      select: { id: true, at: true, action: true, targetType: true, targetId: true, workspaceId: true, data: true, workspace: { select: { name: true } }, actor: { select: { id: true, name: true } }, impersonator: { select: { id: true, name: true } } },
    }),
  ]);
  return {
    ...row, lines,
    allocations: allocations.map((a) => ({ ...a, refunds: a.refunds.map((x) => ({ ...x, createdAt: x.createdAt.toISOString() })) })),
    refunds: allocations.flatMap((a) => a.refunds.map((x) => ({ ...x, paymentId: a.paymentId, createdAt: x.createdAt.toISOString() }))),
    offsitePayments: offsite.map((x) => ({ ...x, receivedOn: x.receivedOn.toISOString().slice(0, 10), voidedAt: iso(x.voidedAt), createdAt: x.createdAt.toISOString() })),
    audit: auditRows.map(toAuditRow),
  };
}

/* ------------------------------------------------------------------------- */
/* 4.4 Payments and refunds                                                  */
/* ------------------------------------------------------------------------- */

type PayStatus = "PENDING" | "SUCCEEDED" | "FAILED" | "ABANDONED" | "REFUNDED" | "PARTIALLY_REFUNDED";
type Purpose = "CARD_AUTHORISATION" | "PLATFORM_INVOICE" | "PARENT_CHECKOUT" | "PAYOUT_RECOVERY" | "AI_CREDITS";
export type PaymentSearch = { purpose?: Purpose; status?: PayStatus; workspaceId?: string; payerUserId?: string; from?: string; to?: string; q?: string; cursor?: string; limit?: number };

const PAY_SELECT = {
  id: true, reference: true, purpose: true, status: true, amountCents: true, feeCents: true, commissionCents: true, workspaceId: true,
  payerUserId: true, platformInvoiceId: true, channel: true, paidAt: true, createdAt: true,
  refunds: { select: { amountCents: true, status: true } },
} satisfies Prisma.PaymentSelect;

async function toPaymentRows(rows: Array<Prisma.PaymentGetPayload<{ select: typeof PAY_SELECT }>>) {
  const ids = [...new Set(rows.map((r) => r.payerUserId).filter((x): x is string => !!x))];
  const names = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u]));
  return rows.map((p) => {
    const refundable = p.status === "SUCCEEDED" || p.status === "PARTIALLY_REFUNDED" ? refundableCents(p.amountCents, p.refunds) : 0;
    return {
      id: p.id, reference: p.reference, purpose: p.purpose, status: p.status, amountCents: p.amountCents, feeCents: p.feeCents, commissionCents: p.commissionCents,
      refundedCents: p.refunds.filter((r) => r.status !== "FAILED").reduce((s, r) => s + r.amountCents, 0), refundableCents: refundable,
      workspaceId: p.workspaceId, payer: p.payerUserId ? (names.get(p.payerUserId) ?? { id: p.payerUserId, name: "" }) : null,
      platformInvoiceId: p.platformInvoiceId, channel: p.channel, paidAt: iso(p.paidAt), createdAt: p.createdAt.toISOString(), confirmToken: p.reference,
    };
  });
}

export function paymentWhere(s: PaymentSearch): Prisma.PaymentWhereInput {
  return {
    ...(s.purpose ? { purpose: s.purpose } : {}),
    ...(s.status ? { status: s.status } : {}),
    ...(s.workspaceId ? { workspaceId: s.workspaceId } : {}),
    ...(s.payerUserId ? { payerUserId: s.payerUserId } : {}),
    ...(range(s.from, s.to) ? { createdAt: range(s.from, s.to) } : {}),
    ...(s.q?.trim() ? { OR: [{ reference: { contains: s.q.trim() } }, { id: s.q.trim() }] } : {}),
  };
}

export async function listPaymentsFor(s: PaymentSearch, o: Opts = {}) {
  const limit = o.max ?? pageLimit(s.limit);
  const rows = await prisma.payment.findMany({ where: { AND: [paymentWhere(s), after("createdAt", s.cursor)] }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1, select: PAY_SELECT });
  const page = pageOf(rows, limit, (r) => r.createdAt);
  return { rows: await toPaymentRows(page.rows), nextCursor: page.nextCursor };
}

export async function adminListPayments(input: PaymentSearch = {}) {
  await requireAdmin();
  return listPaymentsFor(input);
}

function toEventRow(e: { id: string; provider: string; type: string; reference: string | null; status: string; attempts: number; error: string | null; receivedAt: Date; processedAt: Date | null; payload: unknown }) {
  return { ...e, receivedAt: e.receivedAt.toISOString(), processedAt: iso(e.processedAt) };
}

export async function adminGetPayment(input: { id: string }) {
  await requireAdmin();
  const p = await prisma.payment.findUnique({ where: { id: input.id }, select: PAY_SELECT });
  if (!p) throw new AdminError("NOT_FOUND", "No such payment");
  const [[row], allocations, refunds, events, deductions] = await Promise.all([
    toPaymentRows([p]),
    prisma.paymentAllocation.findMany({ where: { paymentId: p.id }, select: { id: true, invoiceId: true, payoutAccountId: true, amountCents: true, shareCents: true, commissionCents: true, feeShareCents: true } }),
    prisma.refund.findMany({ where: { paymentId: p.id }, orderBy: { createdAt: "asc" }, select: { id: true, allocationId: true, amountCents: true, commissionReturnedCents: true, reason: true, status: true, providerRefundId: true, requestedByUserId: true, createdAt: true, processedAt: true, recovery: { select: { id: true, status: true, amountCents: true } } } }),
    prisma.paymentEvent.findMany({ where: { reference: p.reference }, orderBy: { receivedAt: "asc" } }),
    prisma.payoutRecoveryDeduction.findMany({ where: { paymentId: p.id }, select: { id: true, recoveryId: true, amountCents: true, createdAt: true } }),
  ]);
  return {
    ...row, allocations,
    refunds: refunds.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), processedAt: iso(r.processedAt) })),
    events: events.map(toEventRow),
    recoveryDeductions: deductions.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })),
  };
}

export async function failedPaymentsFor(s: { from?: string; to?: string; purpose?: Purpose; cursor?: string; limit?: number }, o: Opts = {}) {
  const page = await listPaymentsFor({ ...s, status: "FAILED" }, o);
  const refs = page.rows.map((r) => r.reference);
  const errs = await prisma.paymentEvent.findMany({ where: { reference: { in: refs }, error: { not: null } }, orderBy: { receivedAt: "desc" }, select: { reference: true, error: true } });
  const errOf = new Map<string, string>();
  for (const e of errs) if (e.reference && !errOf.has(e.reference)) errOf.set(e.reference, e.error!);
  return { rows: page.rows.map((r) => ({ ...r, lastError: errOf.get(r.reference) ?? null })), nextCursor: page.nextCursor };
}

export async function adminFailedPayments(input: { from?: string; to?: string; purpose?: Purpose; cursor?: string; limit?: number } = {}) {
  await requireAdmin();
  return failedPaymentsFor(input);
}

export type RefundSearch = { status?: "PENDING" | "PROCESSED" | "FAILED"; from?: string; to?: string; workspaceId?: string; cursor?: string; limit?: number };

export async function listRefundsFor(s: RefundSearch, o: Opts = {}) {
  const limit = o.max ?? pageLimit(s.limit);
  const where: Prisma.RefundWhereInput = {
    ...(s.status ? { status: s.status } : {}),
    ...(range(s.from, s.to) ? { createdAt: range(s.from, s.to) } : {}),
    ...(s.workspaceId ? { payment: { workspaceId: s.workspaceId } } : {}),
  };
  const rows = await prisma.refund.findMany({
    where: { AND: [where, after("createdAt", s.cursor)] }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1,
    select: {
      id: true, paymentId: true, amountCents: true, commissionReturnedCents: true, reason: true, status: true, requestedByUserId: true, createdAt: true, processedAt: true,
      payment: { select: { reference: true } }, recovery: { select: { id: true, status: true, amountCents: true } },
    },
  });
  const page = pageOf(rows, limit, (r) => r.createdAt);
  const names = new Map((await prisma.user.findMany({ where: { id: { in: page.rows.map((r) => r.requestedByUserId) } }, select: { id: true, name: true } })).map((u) => [u.id, u]));
  return {
    rows: page.rows.map((r) => ({
      id: r.id, paymentId: r.paymentId, reference: r.payment.reference, amountCents: r.amountCents, commissionReturnedCents: r.commissionReturnedCents,
      reason: r.reason, status: r.status, requestedBy: names.get(r.requestedByUserId) ?? { id: r.requestedByUserId, name: "" },
      createdAt: r.createdAt.toISOString(), processedAt: iso(r.processedAt), recovery: r.recovery,
    })),
    nextCursor: page.nextCursor,
  };
}

export async function adminListRefunds(input: RefundSearch = {}) {
  await requireAdmin();
  return listRefundsFor(input);
}

/* ------------------------------------------------------------------------- */
/* 4.5 Payouts                                                               */
/* ------------------------------------------------------------------------- */

export type PayoutSearch = { status?: "PENDING" | "ACTIVE" | "DISABLED"; held?: boolean; workspaceId?: string; cursor?: string; limit?: number };

export async function payoutAccountsFor(s: PayoutSearch, max?: number, now: Date = new Date()) {
  const limit = max ?? pageLimit(s.limit);
  const heldNow: Prisma.PayoutAccountWhereInput = { holdAt: { not: null }, OR: [{ holdUntil: null }, { holdUntil: { gt: now } }] };
  const where: Prisma.PayoutAccountWhereInput = {
    ...(s.status ? { status: s.status } : {}),
    ...(s.workspaceId ? { workspaceId: s.workspaceId } : {}),
    ...(s.held === undefined ? {} : s.held ? heldNow : { NOT: heldNow }),
  };
  const rows = await prisma.payoutAccount.findMany({
    where: { AND: [where, after("createdAt", s.cursor)] }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1,
    select: {
      id: true, membershipId: true, businessName: true, bankName: true, accountNumberLast4: true, status: true, verifiedAt: true, createdAt: true,
      holdAt: true, holdUntil: true, holdReason: true, workspace: { select: { id: true, name: true } },
      recoveries: { where: { status: { in: ["AWAITING_REFUND", "ACTIVE"] } }, select: { amountCents: true, deductions: { select: { amountCents: true } } } },
    },
  });
  const page = pageOf(rows, limit, (r) => r.createdAt);
  const collected = await prisma.paymentAllocation.groupBy({
    by: ["payoutAccountId"],
    where: { payoutAccountId: { in: page.rows.map((r) => r.id) }, payment: { status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] }, paidAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } } },
    _sum: { shareCents: true },
  });
  const col = new Map(collected.map((c) => [c.payoutAccountId, c._sum.shareCents ?? 0]));
  return {
    rows: page.rows.map((a) => ({
      id: a.id, workspace: a.workspace, membershipId: a.membershipId, businessName: a.businessName, bankName: a.bankName, accountNumberLast4: a.accountNumberLast4,
      status: a.status, verifiedAt: iso(a.verifiedAt),
      hold: a.holdAt && (!a.holdUntil || a.holdUntil > now) ? { at: a.holdAt.toISOString(), until: iso(a.holdUntil), reason: a.holdReason ?? "" } : null,
      openRecoveriesCents: a.recoveries.reduce((s, r) => s + r.amountCents - r.deductions.reduce((n, d) => n + d.amountCents, 0), 0),
      collected30dCents: col.get(a.id) ?? 0, createdAt: a.createdAt.toISOString(),
    })),
    nextCursor: page.nextCursor,
  };
}

export async function adminListPayoutAccounts(input: PayoutSearch = {}) {
  await requireAdmin();
  return payoutAccountsFor(input);
}

/* ------------------------------------------------------------------------- */
/* 4.6 Pricing                                                               */
/* ------------------------------------------------------------------------- */

export async function adminListTiers(now: Date = new Date()) {
  await requireAdmin();
  const rows = await prisma.tier.findMany({ orderBy: [{ rank: "asc" }, { activeFrom: "asc" }] });
  return rows.map((t) => ({
    id: t.id, key: t.key, rank: t.rank, name: t.name, priceCents: t.priceCents, aiMarksPerStudent: t.aiMarksPerStudent,
    activeFrom: t.activeFrom.toISOString(), activeTo: iso(t.activeTo),
    current: t.activeFrom <= now && (!t.activeTo || t.activeTo > now),
  }));
}

/* ------------------------------------------------------------------------- */
/* 4.7 Reconciliation and money views                                        */
/* ------------------------------------------------------------------------- */

export type ReconcileSearch = { from?: string; to?: string; purpose?: Purpose; onlyMismatches?: boolean; cursor?: string; limit?: number };

export async function reconcileFor(s: ReconcileSearch, o: Opts = {}, now: Date = new Date()) {
  const limit = o.max ?? pageLimit(s.limit);
  // With onlyMismatches, read further ahead so a page still fills.
  const scan = s.onlyMismatches ? Math.min(limit * 5, 5000) : limit;
  const base = await listPaymentsFor({ from: s.from, to: s.to, purpose: s.purpose, cursor: s.cursor }, { max: scan });
  const ids = base.rows.map((r) => r.id);
  const refs = base.rows.map((r) => r.reference);
  const [alloc, events, refunds, invoices] = await Promise.all([
    prisma.paymentAllocation.groupBy({ by: ["paymentId"], where: { paymentId: { in: ids } }, _sum: { amountCents: true } }),
    prisma.paymentEvent.findMany({ where: { reference: { in: refs } }, orderBy: { receivedAt: "asc" }, select: { reference: true, type: true, status: true } }),
    prisma.refund.findMany({ where: { paymentId: { in: ids }, status: "PENDING" }, select: { paymentId: true, createdAt: true } }),
    prisma.platformInvoice.findMany({ where: { id: { in: base.rows.map((r) => r.platformInvoiceId).filter((x): x is string => !!x) } }, select: { id: true, status: true } }),
  ]);
  const allocOf = new Map(alloc.map((a) => [a.paymentId, a._sum.amountCents ?? 0]));
  const invStatus = new Map(invoices.map((i) => [i.id, i.status]));
  const rows = base.rows.map((p) => {
    const ev = events.filter((e) => e.reference === p.reference);
    const pending = refunds.filter((r) => r.paymentId === p.id).map((r) => r.createdAt).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    const inv = p.platformInvoiceId ? invStatus.get(p.platformInvoiceId) : undefined;
    const problems = reconcileProblems({
      purpose: p.purpose, status: p.status, amountCents: p.amountCents, allocatedCents: allocOf.get(p.id) ?? 0,
      eventCount: ev.length, failedEvents: ev.filter((e) => e.status === "FAILED").length,
      invoicePaidButPaymentFailed: (inv === "PAID" && p.status === "FAILED") || ((inv === "OPEN" || inv === "PAST_DUE") && p.status === "SUCCEEDED"),
      oldestPendingRefundAt: pending,
    }, now);
    return { payment: p, allocatedCents: allocOf.get(p.id) ?? 0, providerEvents: ev.length, lastEventType: ev[ev.length - 1]?.type ?? null, problems };
  });
  const kept = s.onlyMismatches ? rows.filter((r) => r.problems.length > 0) : rows;
  const out = kept.slice(0, limit);
  const lastScanned = s.onlyMismatches ? (kept.length > limit ? out[out.length - 1].payment : base.rows[base.rows.length - 1]) : null;
  const nextCursor = s.onlyMismatches
    ? (kept.length > limit || base.nextCursor) && lastScanned ? (await import("./core")).encodeCursor(new Date(lastScanned.createdAt), lastScanned.id) : null
    : base.nextCursor;
  return { rows: out, nextCursor };
}

export async function adminReconcile(input: ReconcileSearch = {}) {
  await requireAdmin();
  return reconcileFor(input);
}

export async function mrrFor(months = 12, now: Date = new Date()) {
  const keys = lastMonths(Math.min(Math.max(months, 1), 36), now);
  const since = new Date(now.getTime() - (keys.length + 1) * 31 * DAY_MS);
  const paid = await prisma.platformInvoice.findMany({ where: { status: "PAID", paidAt: { gte: since } }, select: { workspaceId: true, paidAt: true, totalCents: true } });
  const series = mrrSeries(paid.map((p) => ({ workspaceId: p.workspaceId, paidAt: p.paidAt!, totalCents: p.totalCents })), keys);
  return { series, currentCents: series[series.length - 1]?.mrrCents ?? 0 };
}

export async function adminMrr(input: { months?: number } = {}) {
  await requireAdmin();
  return mrrFor(input.months ?? 12);
}

/** Money in and out per day or month (Johannesburg time). */
export async function collectionsFor(s: { from?: string; to?: string; groupBy?: "day" | "month" }, now: Date = new Date()) {
  const from = date(s.from) ?? new Date(now.getTime() - 30 * DAY_MS);
  const to = date(s.to) ?? now;
  if (to.getTime() - from.getTime() > 400 * DAY_MS) throw new AdminError("INVALID", "At most 400 days at a time");
  const bucket = (d: Date) => {
    const t = new Date(d.getTime() + 2 * 60 * 60 * 1000).toISOString();
    return s.groupBy === "month" ? t.slice(0, 7) : t.slice(0, 10);
  };
  const [payments, refunds, offsite] = await Promise.all([
    prisma.payment.findMany({ where: { status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED", "REFUNDED"] }, paidAt: { gte: from, lte: to }, purpose: { not: "CARD_AUTHORISATION" } }, select: { purpose: true, amountCents: true, commissionCents: true, paidAt: true } }),
    prisma.refund.findMany({ where: { status: { not: "FAILED" }, createdAt: { gte: from, lte: to } }, select: { amountCents: true, createdAt: true } }),
    prisma.offsitePayment.findMany({ where: { voidedAt: null, createdAt: { gte: from, lte: to } }, select: { amountCents: true, createdAt: true } }),
  ]);
  const out = new Map<string, { bucket: string; platformCents: number; feesCents: number; commissionCents: number; refundsCents: number; offsiteCents: number }>();
  const row = (k: string) => out.get(k) ?? out.set(k, { bucket: k, platformCents: 0, feesCents: 0, commissionCents: 0, refundsCents: 0, offsiteCents: 0 }).get(k)!;
  for (const p of payments) {
    const r = row(bucket(p.paidAt!));
    if (p.purpose === "PARENT_CHECKOUT") { r.feesCents += p.amountCents; r.commissionCents += p.commissionCents; } else r.platformCents += p.amountCents;
  }
  for (const x of refunds) row(bucket(x.createdAt)).refundsCents += x.amountCents;
  for (const x of offsite) row(bucket(x.createdAt)).offsiteCents += x.amountCents;
  return [...out.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));
}

export async function adminCollections(input: { from?: string; to?: string; groupBy?: "day" | "month" } = {}) {
  await requireAdmin();
  return collectionsFor(input);
}

export type EventSearch = { status?: "RECEIVED" | "PROCESSED" | "IGNORED" | "FAILED"; type?: string; reference?: string; from?: string; to?: string; cursor?: string; limit?: number };

export async function listProviderEventsFor(s: EventSearch, o: Opts = {}) {
  const limit = o.max ?? pageLimit(s.limit);
  const where: Prisma.PaymentEventWhereInput = {
    ...(s.status ? { status: s.status } : {}),
    ...(s.type ? { type: s.type } : {}),
    ...(s.reference ? { reference: s.reference } : {}),
    ...(range(s.from, s.to) ? { receivedAt: range(s.from, s.to) } : {}),
  };
  const rows = await prisma.paymentEvent.findMany({ where: { AND: [where, after("receivedAt", s.cursor)] }, orderBy: [{ receivedAt: "desc" }, { id: "desc" }], take: limit + 1 });
  const page = pageOf(rows, limit, (r) => r.receivedAt);
  return { rows: page.rows.map(toEventRow), nextCursor: page.nextCursor };
}

export async function adminListProviderEvents(input: EventSearch = {}) {
  await requireAdmin();
  return listProviderEventsFor(input);
}
