/**
 * The books, database side (docs/revamp/contracts/admin.md 8.5 to 8.7):
 * the closed-period guard, the settlement comparison for one day, and MRR
 * per month (live or from snapshots). Used by the console and by the
 * nightly payments-reconcile job; no permission checks here.
 */

import "server-only";

import type { Prisma } from "@/generated/prisma";
import { getBillingConfig } from "@/features/billing/data";
import { getProvider, type PaymentProvider } from "@/features/payments/provider";
import { prisma } from "@/lib/db";

import {
  addMonths, agingBucket, AGING_BUCKETS, type AgingBucket, compareSettlementDay, dayBounds, dayValue, grossChurnBps, jhbMonth, monthEnd,
  mrrFromLines, nrrBps, periodIsClosed, revenueMovements, type TierMix,
} from "./books-core";
import { AdminError, DAY_MS } from "./core";

type Db = Pick<Prisma.TransactionClient, "accountingPeriod">;

/* ------------------------------------------------------------------------- */
/* 8.7 Closed periods                                                        */
/* ------------------------------------------------------------------------- */

/** Throws PERIOD_CLOSED when the invoice was issued in a closed month. */
export async function assertPeriodOpen(db: Db, issuedAt: Date): Promise<void> {
  const month = jhbMonth(issuedAt);
  const p = await db.accountingPeriod.findUnique({ where: { month }, select: { closedAt: true, reopenedAt: true } });
  if (periodIsClosed(p)) throw new AdminError("PERIOD_CLOSED", `${month} is closed; issue a credit note instead`);
}

/* ------------------------------------------------------------------------- */
/* 8.5 Settlement reconciliation                                             */
/* ------------------------------------------------------------------------- */

/**
 * Compares the provider's records of one Johannesburg day with ours and
 * stores each difference once. A re-run adds only new ones and never
 * reopens a resolved item.
 */
export async function reconcileSettlementDay(day: string, provider: PaymentProvider = getProvider()): Promise<{ found: number; new: number }> {
  const b = dayBounds(day);
  const listed = await provider.listTransactions({ from: new Date(b.start.getTime() - DAY_MS), to: new Date(b.end.getTime() + DAY_MS) });
  const refs = [...new Set(listed.filter((t) => t.reference.startsWith("nx-")).map((t) => t.reference))];
  const local = await prisma.payment.findMany({
    where: { provider: provider.id, reference: { startsWith: "nx-" }, OR: [{ paidAt: { gte: b.start, lt: b.end } }, { reference: { in: refs } }] },
    select: { id: true, reference: true, status: true, amountCents: true, feeCents: true, paidAt: true },
  });
  const findings = compareSettlementDay(b, listed, local);
  if (!findings.length) return { found: 0, new: 0 };
  const r = await prisma.reconciliationItem.createMany({
    data: findings.map((f) => ({
      day: dayValue(day), kind: f.kind, reference: f.reference, paymentId: f.paymentId, localCents: f.localCents, providerCents: f.providerCents,
      detail: { ...f.detail, provider: provider.id } as Prisma.InputJsonValue,
    })),
    skipDuplicates: true,
  });
  return { found: findings.length, new: r.count };
}

/* ------------------------------------------------------------------------- */
/* 8.6 Revenue                                                               */
/* ------------------------------------------------------------------------- */

export type MonthMrr = Map<string, { mrrCents: number; tierMix: TierMix }>;

/**
 * MRR per workspace at `at`: the seat and add-on lines of each workspace's
 * latest paid renewal invoice whose period was running then. Console-made
 * invoices are one-offs and left out.
 */
export async function mrrAt(at: Date): Promise<MonthMrr> {
  const { periodDays } = await getBillingConfig();
  const invoices = await prisma.platformInvoice.findMany({
    where: { consoleMade: false, status: "PAID", opensPeriodStart: { gte: new Date(at.getTime() - periodDays * DAY_MS), lt: at } },
    orderBy: { opensPeriodStart: "desc" },
    select: { workspaceId: true, lines: { select: { kind: true, amountCents: true, quantity: true, tierKey: true } } },
  });
  const out: MonthMrr = new Map();
  for (const inv of invoices) {
    if (out.has(inv.workspaceId)) continue;
    out.set(inv.workspaceId, mrrFromLines(inv.lines));
  }
  return out;
}

/** Freezes a month that has ended, once. Returns the rows written (0 if it was already taken). */
export async function snapshotRevenue(month: string, now: Date = new Date()): Promise<number> {
  if (monthEnd(month) > now) return 0;
  if (await prisma.revenueSnapshot.count({ where: { month } })) return 0;
  const m = await mrrAt(monthEnd(month));
  if (!m.size) return 0;
  const r = await prisma.revenueSnapshot.createMany({
    data: [...m].map(([workspaceId, v]) => ({ month, workspaceId, mrrCents: v.mrrCents, tierMix: v.tierMix })),
    skipDuplicates: true,
  });
  return r.count;
}

export type RevenueMonth = {
  month: string;
  mrrCents: number;
  workspaces: number;
  newCents: number;
  expansionCents: number;
  contractionCents: number;
  churnCents: number;
  reactivationCents: number;
  nrrBps: number | null;
  grossChurnBps: number | null;
  tierMix: TierMix;
  /** Computed now rather than read from a snapshot (the current month, or a past one not yet frozen). */
  live: boolean;
};

/** MRR and its movements for the last `months` months, oldest first. */
export async function revenueMetrics(months: number, now: Date = new Date()): Promise<RevenueMonth[]> {
  const current = jhbMonth(now);
  const first = addMonths(current, -(months - 1));
  const from = addMonths(first, -13);
  const all: string[] = [];
  for (let m = from; m <= current; m = addMonths(m, 1)) all.push(m);

  const snaps = await prisma.revenueSnapshot.findMany({ where: { month: { gte: from, lt: current } }, select: { month: true, workspaceId: true, mrrCents: true, tierMix: true } });
  const frozen = new Map<string, MonthMrr>();
  for (const s of snaps) {
    const m = frozen.get(s.month) ?? new Map();
    m.set(s.workspaceId, { mrrCents: s.mrrCents, tierMix: (s.tierMix ?? {}) as TierMix });
    frozen.set(s.month, m);
  }
  const byMonth = new Map<string, { mrr: MonthMrr; live: boolean }>();
  for (const m of all) {
    const f = frozen.get(m);
    if (f) byMonth.set(m, { mrr: f, live: false });
    else byMonth.set(m, { mrr: await mrrAt(m === current ? now : monthEnd(m)), live: true });
  }

  const cents = (m: string) => new Map([...(byMonth.get(m)?.mrr ?? new Map())].map(([k, v]) => [k, v.mrrCents] as [string, number]));
  const out: RevenueMonth[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < all.length; i++) {
    const m = all[i];
    if (i >= 2) for (const [ws, c] of cents(all[i - 2])) if (c > 0) seen.add(ws);
    if (m < first) continue;
    const cur = cents(m);
    const prev = cents(addMonths(m, -1));
    const mv = revenueMovements(prev, cur, seen);
    const total = [...cur.values()].reduce((a, b) => a + b, 0);
    const prevTotal = [...prev.values()].reduce((a, b) => a + b, 0);
    const tierMix: TierMix = {};
    for (const v of byMonth.get(m)!.mrr.values()) for (const [t, n] of Object.entries(v.tierMix)) tierMix[t] = (tierMix[t] ?? 0) + n;
    out.push({
      month: m, mrrCents: total, workspaces: [...cur.values()].filter((c) => c > 0).length, ...mv,
      nrrBps: nrrBps(cents(addMonths(m, -12)), cur), grossChurnBps: grossChurnBps(prevTotal, mv), tierMix, live: byMonth.get(m)!.live,
    });
  }
  return out;
}

export type AgingRow = { id: string; number: string; workspaceId: string; workspaceName: string; dueAt: Date; cents: number; daysPastDue: number; bucket: AgingBucket };

/** Unpaid invoices past due, by how long. Platform invoices are Nexa's; fee invoices are the tutors'. */
export async function aging(kind: "platform" | "fees", asOf: Date) {
  const rows: AgingRow[] = [];
  const raw = kind === "platform"
    ? await prisma.platformInvoice.findMany({
      where: { status: { in: ["OPEN", "PAST_DUE"] }, dueAt: { lte: asOf } },
      select: { id: true, number: true, workspaceId: true, dueAt: true, totalCents: true, workspace: { select: { name: true } } },
      orderBy: { dueAt: "asc" }, take: 5000,
    })
    : await prisma.invoice.findMany({
      where: { status: "OPEN", dueAt: { lte: asOf } },
      select: { id: true, number: true, workspaceId: true, dueAt: true, totalCents: true, workspace: { select: { name: true } } },
      orderBy: { dueAt: "asc" }, take: 5000,
    });
  for (const r of raw) {
    const bucket = agingBucket(r.dueAt, asOf);
    if (!bucket) continue;
    rows.push({ id: r.id, number: r.number, workspaceId: r.workspaceId, workspaceName: r.workspace.name, dueAt: r.dueAt, cents: r.totalCents, daysPastDue: Math.floor((asOf.getTime() - r.dueAt.getTime()) / DAY_MS), bucket });
  }
  const buckets = AGING_BUCKETS.map((b) => {
    const inB = rows.filter((r) => r.bucket === b);
    return { bucket: b, cents: inB.reduce((a, r) => a + r.cents, 0), invoices: inB.length, workspaces: new Set(inB.map((r) => r.workspaceId)).size };
  });
  return { asOf, buckets, rows, truncated: raw.length >= 5000 };
}
