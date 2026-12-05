/**
 * The books, pure parts (docs/revamp/contracts/admin.md 8.5 to 8.8): months
 * and days in Johannesburg time, closing rules, invoice number gaps, MRR and
 * its movements, aging buckets and the settlement comparison. No database;
 * scripts/check-admin-console.ts tests them.
 */

/** South Africa keeps UTC+2 all year. */
const SAST_MS = 2 * 60 * 60 * 1000;

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isMonth(s: string): boolean {
  return MONTH.test(s);
}

/** "YYYY-MM" of an instant, Johannesburg time. */
export function jhbMonth(d: Date): string {
  return new Date(d.getTime() + SAST_MS).toISOString().slice(0, 7);
}

/** "YYYY-MM-DD" of an instant, Johannesburg time. */
export function jhbDay(d: Date): string {
  return new Date(d.getTime() + SAST_MS).toISOString().slice(0, 10);
}

/** The instant a Johannesburg month starts. */
export function monthStart(month: string): Date {
  const m = MONTH.exec(month);
  if (!m) throw new Error(`Not a month: ${month}`);
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1) - SAST_MS);
}

export function addMonths(month: string, n: number): string {
  const m = MONTH.exec(month);
  if (!m) throw new Error(`Not a month: ${month}`);
  const i = Number(m[1]) * 12 + (Number(m[2]) - 1) + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** The instant a Johannesburg month ends (exclusive). */
export function monthEnd(month: string): Date {
  return monthStart(addMonths(month, 1));
}

/** The instants a Johannesburg day starts and ends (exclusive). */
export function dayBounds(day: string): { start: Date; end: Date } {
  const m = DAY.exec(day);
  if (!m) throw new Error(`Not a day: ${day}`);
  const start = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - SAST_MS);
  if (jhbDay(start) !== day) throw new Error(`Not a day: ${day}`);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

/** The `@db.Date` value Prisma stores for a Johannesburg day. */
export function dayValue(day: string): Date {
  dayBounds(day);
  return new Date(`${day}T00:00:00.000Z`);
}

/* ------------------------------------------------------------------------- */
/* 8.7 Closed periods                                                        */
/* ------------------------------------------------------------------------- */

export type PeriodCloseProblem = "NOT_ENDED" | "HAS_DRAFTS" | null;

/** A month can be closed once it has ended and holds no DRAFT invoices. */
export function periodCloseProblem(input: { month: string; now: Date; drafts: number }): PeriodCloseProblem {
  if (monthEnd(input.month) > input.now) return "NOT_ENDED";
  if (input.drafts > 0) return "HAS_DRAFTS";
  return null;
}

/** A period row counts as closed unless it was reopened after it was last closed. */
export function periodIsClosed(p: { closedAt: Date; reopenedAt: Date | null } | null | undefined): boolean {
  return !!p && (!p.reopenedAt || p.reopenedAt < p.closedAt);
}

/* ------------------------------------------------------------------------- */
/* 8.8 Invoice numbers                                                       */
/* ------------------------------------------------------------------------- */

/**
 * Gaps in a year's NX-YYYY-NNNNNN sequence. Numbers of other years or
 * shapes are ignored. A void invoice keeps its number, so it is no gap.
 */
export function invoiceNumberGaps(year: number, numbers: string[]): { first: string | null; last: string | null; count: number; gaps: string[] } {
  const prefix = `NX-${year}-`;
  const seq = numbers
    .filter((n) => n.startsWith(prefix) && /^\d{6}$/.test(n.slice(prefix.length)))
    .map((n) => Number(n.slice(prefix.length)))
    .sort((a, b) => a - b);
  const fmt = (i: number) => `${prefix}${String(i).padStart(6, "0")}`;
  if (!seq.length) return { first: null, last: null, count: 0, gaps: [] };
  const have = new Set(seq);
  const gaps: string[] = [];
  for (let i = 1; i < seq[seq.length - 1] && gaps.length < 500; i++) if (!have.has(i)) gaps.push(fmt(i));
  return { first: fmt(seq[0]), last: fmt(seq[seq.length - 1]), count: have.size, gaps };
}

/** The confirm token for a VAT settings change. */
export function vatConfirmToken(rateBps: number): string {
  return `VAT ${rateBps}`;
}

/* ------------------------------------------------------------------------- */
/* 8.6 Revenue                                                               */
/* ------------------------------------------------------------------------- */

export type TierMix = Record<string, number>;
type MrrLine = { kind: string; amountCents: number; quantity: number; tierKey: string | null };

/**
 * MRR of one renewal invoice: its seat (ADVANCE) and add-on lines, less
 * discount and waiver. Catch-up, tier upgrades, pass-through, credit notes
 * and VAT are left out. Never below zero (a waived workspace is 0).
 */
export function mrrFromLines(lines: MrrLine[]): { mrrCents: number; tierMix: TierMix } {
  let cents = 0;
  const tierMix: TierMix = {};
  for (const l of lines) {
    if (l.kind === "ADVANCE" || l.kind === "ADDON" || l.kind === "DISCOUNT" || l.kind === "COMP") cents += l.amountCents;
    if (l.kind === "ADVANCE" && l.tierKey) tierMix[l.tierKey] = (tierMix[l.tierKey] ?? 0) + l.quantity;
  }
  return { mrrCents: Math.max(0, cents), tierMix };
}

export type Movements = { newCents: number; expansionCents: number; contractionCents: number; churnCents: number; reactivationCents: number };

/**
 * How MRR moved from one month to the next, per workspace. `seenBefore`
 * holds workspaces that had MRR in any month before `prev`: coming back
 * after that is a reactivation, not new revenue.
 */
export function revenueMovements(prev: Map<string, number>, cur: Map<string, number>, seenBefore: Set<string>): Movements {
  const m: Movements = { newCents: 0, expansionCents: 0, contractionCents: 0, churnCents: 0, reactivationCents: 0 };
  for (const [ws, now] of cur) {
    const was = prev.get(ws) ?? 0;
    if (now <= 0) continue;
    if (was <= 0) {
      if (seenBefore.has(ws)) m.reactivationCents += now;
      else m.newCents += now;
    } else if (now > was) m.expansionCents += now - was;
    else if (now < was) m.contractionCents += was - now;
  }
  for (const [ws, was] of prev) if (was > 0 && (cur.get(ws) ?? 0) <= 0) m.churnCents += was;
  return m;
}

/** Net revenue retention, in basis points: today's MRR of a year-ago cohort over its MRR then. Null without a cohort. */
export function nrrBps(then: Map<string, number>, now: Map<string, number>): number | null {
  let base = 0;
  let kept = 0;
  for (const [ws, was] of then) {
    if (was <= 0) continue;
    base += was;
    kept += now.get(ws) ?? 0;
  }
  return base > 0 ? Math.round((kept / base) * 10_000) : null;
}

/** Gross churn, in basis points: MRR lost to churn and contraction over last month's MRR. */
export function grossChurnBps(prevMrrCents: number, m: Pick<Movements, "churnCents" | "contractionCents">): number | null {
  return prevMrrCents > 0 ? Math.round(((m.churnCents + m.contractionCents) / prevMrrCents) * 10_000) : null;
}

export const AGING_BUCKETS = ["0-30", "31-60", "61-90", "90+"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

/** Which bucket an unpaid invoice falls in; null when not yet due. */
export function agingBucket(dueAt: Date, asOf: Date): AgingBucket | null {
  const days = Math.floor((asOf.getTime() - dueAt.getTime()) / (24 * 60 * 60 * 1000));
  if (asOf < dueAt) return null;
  if (days <= 30) return "0-30";
  if (days <= 60) return "31-60";
  if (days <= 90) return "61-90";
  return "90+";
}

/* ------------------------------------------------------------------------- */
/* 8.5 Settlement reconciliation                                             */
/* ------------------------------------------------------------------------- */

export type ProviderTx = { reference: string; status: string; amountCents: number; feeCents?: number | null; paidAt?: Date | null };
export type LocalPayment = { id: string; reference: string; status: string; amountCents: number; feeCents: number | null; paidAt: Date | null };
export type ReconKind = "MISSING_LOCAL" | "MISSING_PROVIDER" | "AMOUNT_MISMATCH" | "STATUS_MISMATCH" | "FEE_MISMATCH" | "REFUND_MISMATCH";
export type ReconFinding = { kind: ReconKind; reference: string; paymentId: string | null; localCents: number | null; providerCents: number | null; detail: Record<string, unknown> };

const PAID = new Set(["SUCCEEDED", "REFUNDED", "PARTIALLY_REFUNDED"]);

/**
 * Compares one day. `provider` is the provider's list around the day (a
 * day either side, so payments near midnight are found); `local` is ours,
 * Nexa references only. A payment is judged on the day it was paid: by
 * the provider's time for one we lack, by ours for one the provider lacks.
 */
export function compareSettlementDay(day: { start: Date; end: Date }, provider: ProviderTx[], local: LocalPayment[]): ReconFinding[] {
  const inDay = (d: Date | null | undefined) => !!d && d >= day.start && d < day.end;
  const out: ReconFinding[] = [];
  const byRef = new Map(local.map((p) => [p.reference, p]));
  const provByRef = new Map<string, ProviderTx>();
  for (const t of provider) {
    if (!t.reference.startsWith("nx-")) continue;
    const had = provByRef.get(t.reference);
    if (!had || t.status === "success") provByRef.set(t.reference, t);
  }

  for (const t of provByRef.values()) {
    if (t.status !== "success") continue;
    const p = byRef.get(t.reference);
    if (!p) {
      if (inDay(t.paidAt)) out.push({ kind: "MISSING_LOCAL", reference: t.reference, paymentId: null, localCents: null, providerCents: t.amountCents, detail: { providerStatus: t.status } });
      continue;
    }
    if (!inDay(p.paidAt ?? t.paidAt)) continue;
    if (!PAID.has(p.status)) {
      out.push({ kind: "STATUS_MISMATCH", reference: t.reference, paymentId: p.id, localCents: p.amountCents, providerCents: t.amountCents, detail: { localStatus: p.status, providerStatus: t.status } });
      continue;
    }
    if (p.amountCents !== t.amountCents) {
      out.push({ kind: "AMOUNT_MISMATCH", reference: t.reference, paymentId: p.id, localCents: p.amountCents, providerCents: t.amountCents, detail: {} });
    }
    if (t.feeCents != null && p.feeCents != null && t.feeCents !== p.feeCents) {
      out.push({ kind: "FEE_MISMATCH", reference: t.reference, paymentId: p.id, localCents: p.feeCents, providerCents: t.feeCents, detail: {} });
    }
  }

  for (const p of local) {
    if (!PAID.has(p.status) || !inDay(p.paidAt)) continue;
    const t = provByRef.get(p.reference);
    if (t?.status === "success") continue;
    out.push(t
      ? { kind: "STATUS_MISMATCH", reference: p.reference, paymentId: p.id, localCents: p.amountCents, providerCents: t.amountCents, detail: { localStatus: p.status, providerStatus: t.status } }
      : { kind: "MISSING_PROVIDER", reference: p.reference, paymentId: p.id, localCents: p.amountCents, providerCents: null, detail: { localStatus: p.status } });
  }
  return out;
}
