/**
 * Labels, URL filters and small rules for the books screens: settlement
 * checks, revenue movements, aging, closed months and VAT
 * (contracts/admin.md 8.8a). Pure (scripts/check-admin-ui.ts).
 */

import type { StatusTone } from "@/components/shell/status-chip";

import type { FilterSpec } from "../url-state";

type Label = { label: string; tone: StatusTone };

export const SETTLEMENT_KIND: Record<string, Label> = {
  MISSING_LOCAL: { label: "Paid, not in Nexa", tone: "danger" },
  MISSING_PROVIDER: { label: "In Nexa, not paid", tone: "danger" },
  AMOUNT_MISMATCH: { label: "Amount differs", tone: "warning" },
  STATUS_MISMATCH: { label: "Status differs", tone: "warning" },
  FEE_MISMATCH: { label: "Fee differs", tone: "info" },
  REFUND_MISMATCH: { label: "Refund differs", tone: "warning" },
};

export const SETTLEMENT_STATUS: Record<string, Label> = {
  OPEN: { label: "Open", tone: "warning" },
  RESOLVED: { label: "Resolved", tone: "success" },
};

export const SETTLEMENT_FILTERS = {
  status: { kind: "enum", values: ["OPEN", "RESOLVED", "ALL"] },
  kind: { kind: "enum", values: Object.keys(SETTLEMENT_KIND) },
  from: { kind: "date" },
  to: { kind: "date" },
  cursor: { kind: "text", max: 200 },
} satisfies Record<string, FilterSpec>;

export const AGING_FILTERS = {
  kind: { kind: "enum", values: ["platform", "fees"] },
  asOf: { kind: "date" },
  bucket: { kind: "enum", values: ["0-30", "31-60", "61-90", "90+"] },
} satisfies Record<string, FilterSpec>;

export const AGING_LABEL: Record<string, string> = { "0-30": "Up to 30 days", "31-60": "31 to 60 days", "61-90": "61 to 90 days", "90+": "Over 90 days" };

/** Basis points as a percentage: 10250 → "102.5%"; null → "—". */
export function bpsPercent(bps: number | null | undefined): string {
  if (bps === null || bps === undefined) return "—";
  return `${(bps / 100).toLocaleString("en-ZA", { maximumFractionDigits: 2 })}%`;
}

/** A typed percentage as basis points: "15" or "15,5%" → 1500 or 1550; null when not 0 to 50. */
export function percentToBps(s: string): number | null {
  const t = s.replace(/[\s%]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return bps <= 5000 ? bps : null;
}

/** A South African VAT number: 10 digits starting with 4. */
export const isVatNumber = (s: string) => /^4\d{9}$/.test(s.trim());

/** The day before `today` (YYYY-MM-DD), the latest day a settlement check can run for. */
export function dayBefore(today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** The months from `from` to `to` inclusive (YYYY-MM); empty when reversed. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    if (out.length > 400) break;
  }
  return out;
}

/** Why a month can't be closed yet, in words, or null. Mirrors A's periodCloseProblem. */
export function closeBlocker(p: { month: string; drafts: number }, thisMonth: string): string | null {
  if (p.month >= thisMonth) return "The month hasn't ended yet.";
  if (p.drafts > 0) return `${p.drafts} draft ${p.drafts === 1 ? "invoice" : "invoices"} still open; issue or delete ${p.drafts === 1 ? "it" : "them"} first.`;
  return null;
}
