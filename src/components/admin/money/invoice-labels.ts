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

export const emptyLine = (): LineDraft => ({ description: "", quantity: "1", unitRand: "", kind: "" });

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

export const METERS = ["ACTIVE_STUDENTS", "AI_MARKS", "LIVE_ROOM_MINUTES", "STORAGE_MB", "API_REQUESTS"] as const;
export type Meter = (typeof METERS)[number];
export const METER_LABEL: Record<Meter, { label: string; unit: string }> = {
  ACTIVE_STUDENTS: { label: "Active students", unit: "students" },
  AI_MARKS: { label: "AI marking", unit: "marks" },
  LIVE_ROOM_MINUTES: { label: "Live classes", unit: "minutes" },
  STORAGE_MB: { label: "Storage", unit: "MB" },
  API_REQUESTS: { label: "API requests", unit: "requests" },
};
export const meterLabel = (m: string) => METER_LABEL[m as Meter]?.label ?? m;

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
