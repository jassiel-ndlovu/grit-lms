/**
 * Rules for the console's own platform invoices, discount code edits and
 * usage caps (contracts/admin.md 4.1, 4.2, 4.6). Pure
 * (scripts/check-admin-ui.ts).
 */

import { randToCents } from "./money-labels";

export type LineKind = "ADDON" | "CATCH_UP" | "PASS_THROUGH";
export const LINE_KIND: Record<LineKind, string> = { ADDON: "Add-on", CATCH_UP: "Catch-up", PASS_THROUGH: "Passed on at cost" };

/** A line as typed: rand and quantity are text until checked. */
export type LineDraft = { description: string; quantity: string; unitRand: string; kind: LineKind | "" };
export type LineInput = { description: string; quantity: number; unitPriceCents: number; kind?: LineKind };

export const emptyLine = (): LineDraft => ({ description: "", quantity: "1", unitRand: "", kind: "ADDON" });

/** Checked lines, or the first problem in words. */
export function readLines(drafts: LineDraft[]): { lines: LineInput[] } | { error: string } {
  const filled = drafts.filter((d) => d.description.trim() || d.unitRand.trim());
  if (!filled.length) return { error: "Add at least one line." };
  if (filled.length > 50) return { error: "At most 50 lines." };
  const lines: LineInput[] = [];
  for (const [i, d] of filled.entries()) {
    const n = i + 1;
    const description = d.description.trim();
    if (!description) return { error: `Line ${n} needs a description.` };
    if (description.length > 200) return { error: `Line ${n}'s description is over 200 characters.` };
    const quantity = Number(d.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) return { error: `Line ${n}'s quantity must be a whole number from 1 to 10 000.` };
    const unitPriceCents = randToCents(d.unitRand);
    if (unitPriceCents === null) return { error: `Line ${n}'s price must be an amount in rand, like 250 or 250.00.` };
    lines.push({ description, quantity, unitPriceCents, ...(d.kind ? { kind: d.kind } : {}) });
  }
  return { lines };
}

/** A console invoice's editable lines as drafts; discount and VAT lines are worked out again on save. */
export function linesToDrafts(lines: Array<{ kind: string; description: string; quantity: number; unitPriceCents: number }>): LineDraft[] {
  return lines
    .filter((l) => l.kind === "ADDON" || l.kind === "CATCH_UP" || l.kind === "PASS_THROUGH")
    .map((l) => ({ description: l.description, quantity: String(l.quantity), unitRand: (l.unitPriceCents / 100).toFixed(2), kind: l.kind as LineKind }));
}

/** Whether a platform invoice's lines can be edited, or why not. */
export function editBlocker(i: { consoleMade: boolean; status: string; periodClosed: boolean; paidCents: number }): string | null {
  if (!i.consoleMade) return "A renewal can't be edited; void and re-issue it, or issue a credit note.";
  if (!["DRAFT", "OPEN", "PAST_DUE"].includes(i.status)) return `It is ${i.status.toLowerCase().replace("_", " ")}.`;
  if (i.periodClosed) return "Its month is closed; issue a credit note instead.";
  if (i.paidCents > 0) return "It has a payment; refund or void that first.";
  return null;
}

/** Lines' total in cents, before discount and VAT. */
export const linesTotal = (lines: LineInput[]) => lines.reduce((a, l) => a + l.quantity * l.unitPriceCents, 0);

/** Which console actions a platform invoice in this status allows. */
export function invoiceActionsFor(status: string): { issue: boolean; send: boolean; reissue: boolean } {
  return {
    issue: status === "DRAFT",
    send: status === "OPEN" || status === "PAST_DUE" || status === "PAID",
    reissue: status === "DRAFT" || status === "OPEN" || status === "PAST_DUE",
  };
}

export const METERS = ["ACTIVE_STUDENTS", "AI_MARKS", "AI_SPEND_CENTS", "LIVE_ROOM_MINUTES", "STORAGE_MB", "API_REQUESTS"] as const;
export type Meter = (typeof METERS)[number];
export const METER_LABEL: Record<Meter, { label: string; unit: string }> = {
  ACTIVE_STUDENTS: { label: "Active students", unit: "students" },
  AI_MARKS: { label: "AI marking", unit: "marks" },
  AI_SPEND_CENTS: { label: "AI spend", unit: "rand" },
  LIVE_ROOM_MINUTES: { label: "Live classes", unit: "minutes" },
  STORAGE_MB: { label: "Storage", unit: "MB" },
  API_REQUESTS: { label: "API requests", unit: "requests" },
};
export const meterLabel = (m: string) => METER_LABEL[m as Meter]?.label ?? m;

/** A cap's quantity in words: rand for AI spend (stored in cents), else the meter's unit. */
export function capWords(meter: string, n: number | null): string {
  if (n === null) return "No cap";
  if (meter === "AI_SPEND_CENTS") return `R${(n / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${n.toLocaleString("en-ZA")} ${METER_LABEL[meter as Meter]?.unit ?? ""}`.trim();
}

/** A typed cap for a meter: rand for AI spend (to cents), else a whole number. "" means no cap. */
export function readMeterCap(meter: string, s: string): { value: number | null } | { error: string } {
  if (meter !== "AI_SPEND_CENTS") return readCap(s);
  if (!s.trim()) return { value: null };
  const cents = randToCents(s);
  if (cents === null) return { error: "Enter an amount in rand, like 500 or 500.00, or leave it empty for no cap." };
  return cents <= 10_000_000 ? { value: cents } : { error: "At most R100 000." };
}

/** A typed cap: "" means no cap (null); otherwise a whole number up to 10 000 000. */
export function readCap(s: string): { value: number | null } | { error: string } {
  const t = s.replace(/\s/g, "");
  if (!t) return { value: null };
  if (!/^\d+$/.test(t)) return { error: "Enter a whole number, or leave it empty for no cap." };
  const n = Number(t);
  return n <= 10_000_000 ? { value: n } : { error: "At most 10 000 000." };
}

/** A typed optional positive whole number ("" → null). */
export function readLimit(s: string): { value: number | null } | { error: string } {
  const t = s.replace(/\s/g, "");
  if (!t) return { value: null };
  if (!/^\d+$/.test(t) || Number(t) < 1) return { error: "Enter a whole number of at least 1, or leave it empty for no limit." };
  return { value: Number(t) };
}
