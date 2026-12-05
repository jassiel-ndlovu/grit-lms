/**
 * Labels, tones and URL filter specs for the Nexa admin money screens
 * (contracts/admin.md 4). Pure (scripts/check-admin-ui.ts).
 */

import type { StatusTone } from "@/components/shell/status-chip";

import type { FilterSpec } from "../url-state";

type Label = { label: string; tone: StatusTone };
const look = (table: Record<string, Label>, s: string): Label => table[s] ?? { label: s.toLowerCase().replace(/_/g, " "), tone: "neutral" };
const opts = (table: Record<string, Label>) => Object.entries(table).map(([value, l]) => ({ value, label: l.label }));

export const PLATFORM_INVOICE_STATUS: Record<string, Label> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  OPEN: { label: "Open", tone: "info" },
  PAID: { label: "Paid", tone: "success" },
  PAST_DUE: { label: "Past due", tone: "warning" },
  VOID: { label: "Void", tone: "neutral" },
  UNCOLLECTIBLE: { label: "Uncollectible", tone: "danger" },
};
export const FEE_INVOICE_STATUS: Record<string, Label> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  OPEN: { label: "Open", tone: "info" },
  PAID: { label: "Paid", tone: "success" },
  VOID: { label: "Void", tone: "neutral" },
  REFUNDED: { label: "Refunded", tone: "warning" },
  PARTIALLY_REFUNDED: { label: "Part refunded", tone: "warning" },
};
export const PAYMENT_STATUS: Record<string, Label> = {
  PENDING: { label: "Pending", tone: "info" },
  SUCCEEDED: { label: "Succeeded", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
  ABANDONED: { label: "Abandoned", tone: "neutral" },
  REFUNDED: { label: "Refunded", tone: "warning" },
  PARTIALLY_REFUNDED: { label: "Part refunded", tone: "warning" },
};
export const PAYMENT_PURPOSE: Record<string, Label> = {
  PLATFORM_INVOICE: { label: "Platform invoice", tone: "neutral" },
  PARENT_CHECKOUT: { label: "Parent fees", tone: "neutral" },
  AI_CREDITS: { label: "AI credits", tone: "neutral" },
  PAYOUT_RECOVERY: { label: "Payout recovery", tone: "neutral" },
  CARD_AUTHORISATION: { label: "Card check", tone: "neutral" },
};
export const REFUND_STATUS: Record<string, Label> = {
  PENDING: { label: "Pending", tone: "info" },
  PROCESSED: { label: "Processed", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
};
export const PAYOUT_STATUS: Record<string, Label> = {
  PENDING: { label: "Pending checks", tone: "info" },
  ACTIVE: { label: "Active", tone: "success" },
  DISABLED: { label: "Disabled", tone: "neutral" },
};
export const DUNNING_STAGE: Record<string, Label> = {
  NONE: { label: "None", tone: "neutral" },
  DAY0: { label: "Day 0", tone: "info" },
  DAY3: { label: "Day 3", tone: "warning" },
  DAY7: { label: "Day 7", tone: "warning" },
  LOCKED: { label: "Locked", tone: "danger" },
};
export const EVENT_STATUS: Record<string, Label> = {
  RECEIVED: { label: "Received", tone: "info" },
  PROCESSED: { label: "Processed", tone: "success" },
  IGNORED: { label: "Ignored", tone: "neutral" },
  FAILED: { label: "Failed", tone: "danger" },
};
export const DISCOUNT_SCOPE: Record<string, Label> = {
  WORKSPACE_BILL: { label: "Workspace bill", tone: "neutral" },
  TIER: { label: "Plan", tone: "neutral" },
  ADDON: { label: "Add-on", tone: "neutral" },
  PARENT_INVOICE: { label: "Parent invoice", tone: "neutral" },
};
/** Reconciliation problems (admin.md 4.7), in words. */
export const RECONCILE_PROBLEM: Record<string, Label> = {
  UNALLOCATED: { label: "Allocations don't add up", tone: "danger" },
  NO_EVENT: { label: "No payment event", tone: "warning" },
  EVENT_FAILED: { label: "Event failed", tone: "danger" },
  STATUS_MISMATCH: { label: "Invoice and payment disagree", tone: "danger" },
  REFUND_PENDING_7D: { label: "Refund pending over 7 days", tone: "warning" },
};

export const statusOf = look;
export const optionsOf = opts;

const keys = (t: Record<string, Label>) => Object.keys(t);
const CURSOR: FilterSpec = { kind: "text", max: 200 };
const YESNO: FilterSpec = { kind: "enum", values: ["yes", "no"] };

export const PLATFORM_INVOICE_FILTERS = {
  status: { kind: "enum", values: keys(PLATFORM_INVOICE_STATUS) },
  dunningStage: { kind: "enum", values: keys(DUNNING_STAGE) },
  overdue: YESNO,
  workspaceId: { kind: "id" },
  issuedFrom: { kind: "date" },
  issuedTo: { kind: "date" },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

export const FEE_INVOICE_FILTERS = {
  status: { kind: "enum", values: keys(FEE_INVOICE_STATUS) },
  overdue: YESNO,
  workspaceId: { kind: "id" },
  studentUserId: { kind: "id" },
  payerUserId: { kind: "id" },
  payoutAccountId: { kind: "id" },
  dueFrom: { kind: "date" },
  dueTo: { kind: "date" },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

export const PAYMENT_FILTERS = {
  q: { kind: "text", max: 80 },
  purpose: { kind: "enum", values: keys(PAYMENT_PURPOSE) },
  status: { kind: "enum", values: keys(PAYMENT_STATUS) },
  workspaceId: { kind: "id" },
  payerUserId: { kind: "id" },
  from: { kind: "date" },
  to: { kind: "date" },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

export const REFUND_FILTERS = {
  status: { kind: "enum", values: keys(REFUND_STATUS) },
  workspaceId: { kind: "id" },
  from: { kind: "date" },
  to: { kind: "date" },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

export const PAYOUT_FILTERS = {
  status: { kind: "enum", values: keys(PAYOUT_STATUS) },
  held: YESNO,
  workspaceId: { kind: "id" },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

export const DUNNING_FILTERS = {
  stage: { kind: "enum", values: keys(DUNNING_STAGE).filter((s) => s !== "NONE") },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

export const RECONCILE_FILTERS = {
  purpose: { kind: "enum", values: keys(PAYMENT_PURPOSE) },
  all: YESNO,
  from: { kind: "date" },
  to: { kind: "date" },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

export const EVENT_FILTERS = {
  status: { kind: "enum", values: keys(EVENT_STATUS) },
  type: { kind: "text", max: 80 },
  reference: { kind: "text", max: 120 },
  from: { kind: "date" },
  to: { kind: "date" },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

export const REDEMPTION_FILTERS = {
  discountCodeId: { kind: "id" },
  workspaceId: { kind: "id" },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

/** A "to" date in the URL (yyyy-mm-dd) as the end of that day, for queries that compare with lte. */
export const endOfDay = (d: string | undefined) => (d ? `${d}T23:59:59.999Z` : undefined);
/** "yes" / "no" in the URL as a boolean, or undefined. */
export const yesNo = (v: string | undefined) => (v === "yes" ? true : v === "no" ? false : undefined);

/**
 * The CSV route's query string for a money list (admin.md 1, "CSV"). Drops
 * the cursor, turns yes/no into true/false, and maps the page's own keys to
 * the query's (e.g. `all` → `onlyMismatches`).
 */
export function moneyExportHref(kind: string, f: Record<string, string | undefined>, rename: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  const pairs = Object.entries(f)
    .filter((e): e is [string, string] => e[0] !== "cursor" && !!e[1])
    .map(([k, v]) => [rename[k] ?? k, v === "yes" ? "true" : v === "no" ? "false" : v] as const)
    .sort((a, b) => a[0].localeCompare(b[0]));
  for (const [k, v] of pairs) p.set(k, v);
  const s = p.toString();
  return `/api/admin/export/${kind}${s ? `?${s}` : ""}`;
}

/** Days between a due date and now; positive when past due. */
export function daysPastDue(dueIso: string, now: number): number {
  return Math.floor((now - new Date(dueIso).getTime()) / 86_400_000);
}

/** "1 250,50" or "1250.50" → cents, or null. */
export function randToCents(s: string): number | null {
  const t = s.replace(/[\sR]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

/** "2026-12-05" (day) or "2026-12" (month) for an instant, in South African time (UTC+2, as A's buckets). */
export function saBucket(d: Date, groupBy: "day" | "month"): string {
  const t = new Date(d.getTime() + 2 * 3_600_000).toISOString();
  return groupBy === "month" ? t.slice(0, 7) : t.slice(0, 10);
}

/**
 * Every day or month from `from` to `to`, with A's buckets where they exist
 * and zeros elsewhere, so the time axis is even. At most 400 buckets.
 */
export function fillBuckets<T extends { bucket: string }>(rows: T[], from: Date, to: Date, groupBy: "day" | "month", zero: (bucket: string) => T): T[] {
  const have = new Map(rows.map((r) => [r.bucket, r]));
  const out: T[] = [];
  const last = saBucket(to, groupBy);
  let cur = saBucket(from, groupBy);
  while (cur <= last && out.length < 400) {
    out.push(have.get(cur) ?? zero(cur));
    if (groupBy === "day") cur = new Date(Date.parse(`${cur}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    else {
      const [y, m] = cur.split("-").map(Number);
      cur = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    }
  }
  return out;
}
