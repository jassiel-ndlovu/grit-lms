/**
 * The admin console's pure rules (docs/revamp/contracts/admin.md): permission
 * levels, confirm tokens, who may be acted on, suspension and deletion
 * dates, money arithmetic, cursors and CSV. No database, no server-only
 * imports, so scripts/check-admin-console.ts can run it in CI.
 */

import { createHmac } from "node:crypto";

import { discountAmount } from "@/features/billing/pricing";
import { UserError } from "@/lib/user-error";
import type { Permission } from "@/lib/viewer-core";

/* ------------------------------------------------------------------------- */
/* Errors                                                                    */
/* ------------------------------------------------------------------------- */

export type AdminErrorCode = "NOT_FOUND" | "FORBIDDEN" | "CONFIRM_MISMATCH" | "CONFLICT" | "INVALID" | "DISABLED";

/** Shown to the admin as "CODE: message" (contracts/admin.md 1). */
export class AdminError extends UserError {
  constructor(public code: AdminErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = "AdminError";
  }
}

/* ------------------------------------------------------------------------- */
/* Permission levels                                                         */
/* ------------------------------------------------------------------------- */

export type AdminLevel = "read" | "write" | "destructive" | "impersonate";

const LEVEL_PERMISSION: Record<AdminLevel, Permission> = {
  read: "admin.console",
  write: "admin.console",
  destructive: "admin.override",
  impersonate: "admin.impersonate",
};

/** True when this viewer may act at this level. Every level also needs the NEXA_ADMIN platform role and no impersonation in progress. */
export function adminLevelAllowed(
  viewer: { user: { platformRole: string }; permissions: readonly Permission[]; impersonatedBy: unknown },
  level: AdminLevel,
): boolean {
  if (viewer.user.platformRole !== "NEXA_ADMIN") return false;
  if (viewer.impersonatedBy) return false;
  if (!viewer.permissions.includes("admin.console")) return false;
  return viewer.permissions.includes(LEVEL_PERMISSION[level]);
}

/**
 * Who an admin may act on (contracts/admin.md 1, self-protection). Returns
 * an error message, or null when allowed.
 */
export function targetProblem(input: {
  actorUserId: string;
  targetUserId: string;
  targetIsNexaAdmin: boolean;
  actorHasOverride: boolean;
  action: "suspend" | "delete" | "demote" | "merge" | "reset_2fa" | "impersonate" | "other";
}): string | null {
  const self = input.actorUserId === input.targetUserId;
  if (self && input.action !== "other") return "You can't do that to your own account";
  if (input.action === "impersonate" && input.targetIsNexaAdmin) return "Nexa admins can't be impersonated";
  if (input.targetIsNexaAdmin && !input.actorHasOverride) return "Acting on another Nexa admin needs admin.override";
  return null;
}

/* ------------------------------------------------------------------------- */
/* Confirm tokens                                                            */
/* ------------------------------------------------------------------------- */

/** The email, or the username when the email is a placeholder. */
export function userConfirmToken(u: { email: string; username: string | null; emailIsPlaceholder: boolean }): string {
  return u.emailIsPlaceholder && u.username ? u.username : u.email;
}

/** For a new tier price: "<KEY> <priceCents>", so a slip in the amount fails. */
export function tierPriceConfirmToken(key: string, priceCents: number): string {
  return `${key} ${priceCents}`;
}

/** Trimmed, case-insensitive comparison. Throws CONFIRM_MISMATCH. */
export function assertConfirm(given: string | undefined | null, expected: string): void {
  const a = (given ?? "").trim().toLowerCase();
  if (!a || a !== expected.trim().toLowerCase()) {
    throw new AdminError("CONFIRM_MISMATCH", `Type ${expected} to confirm`);
  }
}

/* ------------------------------------------------------------------------- */
/* Accounts                                                                  */
/* ------------------------------------------------------------------------- */

export const DAY_MS = 24 * 60 * 60 * 1000;

/** A suspension is in force from suspendedAt until suspendedUntil (open-ended when null). */
export function suspensionActive(u: { suspendedAt: Date | null; suspendedUntil: Date | null }, now: Date = new Date()): boolean {
  if (!u.suspendedAt) return false;
  return !u.suspendedUntil || u.suspendedUntil > now;
}

/** The day an account scheduled for deletion is anonymised. */
export function deletionDueAt(requestedAt: Date, graceDays: number): Date {
  return new Date(requestedAt.getTime() + graceDays * DAY_MS);
}

export type AccountKind = "student" | "parent" | "tutor" | "staff" | "owner" | "admin";
export type AccountStatus = "active" | "suspended" | "deletion_scheduled" | "deleted" | "unverified";

export function accountKinds(input: {
  platformRole: string;
  membershipRoles: readonly string[];
  learnerCount: number;
  activeGuardianOf: number;
}): AccountKind[] {
  const out: AccountKind[] = [];
  if (input.membershipRoles.includes("OWNER")) out.push("owner");
  if (input.membershipRoles.includes("ADMIN")) out.push("staff");
  if (input.membershipRoles.includes("TUTOR")) out.push("tutor");
  if (input.learnerCount > 0) out.push("student");
  if (input.activeGuardianOf > 0) out.push("parent");
  if (input.platformRole === "NEXA_ADMIN") out.push("admin");
  return out;
}

export function accountStatus(
  u: { deletedAt: Date | null; deletionRequestedAt: Date | null; suspendedAt: Date | null; suspendedUntil: Date | null; emailConfirmed: boolean; emailIsPlaceholder: boolean },
  now: Date = new Date(),
): AccountStatus {
  if (u.deletedAt) return "deleted";
  if (u.deletionRequestedAt) return "deletion_scheduled";
  if (suspensionActive(u, now)) return "suspended";
  if (!u.emailConfirmed && !u.emailIsPlaceholder) return "unverified";
  return "active";
}

/** The legacy role a user falls back to when NEXA_ADMIN is removed. */
export function legacyRoleFromTenancy(t: { memberships: number; learners: number; guardianOf: number }): "TUTOR" | "STUDENT" | "PARENT" {
  if (t.memberships > 0) return "TUTOR";
  if (t.learners > 0) return "STUDENT";
  if (t.guardianOf > 0) return "PARENT";
  return "STUDENT";
}

/* ------------------------------------------------------------------------- */
/* Money                                                                     */
/* ------------------------------------------------------------------------- */

export type CustomLine = { description: string; quantity: number; unitPriceCents: number };

/** A whole number of cents, within ±R1,000,000 per line. */
function assertCents(n: number, what: string) {
  if (!Number.isSafeInteger(n)) throw new AdminError("INVALID", `${what} must be whole cents`);
  if (Math.abs(n) > 100_000_000) throw new AdminError("INVALID", `${what} is too large`);
}

/**
 * Totals for a console-made platform invoice, with the renewal arithmetic
 * (billing/pricing.ts): lines, then discount, then credit, then VAT. Never
 * below zero.
 */
export function customInvoiceTotals(input: {
  lines: readonly CustomLine[];
  discount?: { kind: "PERCENT" | "FIXED"; percentBps: number | null; amountCents: number | null } | null;
  creditAvailableCents?: number;
  vatRateBps: number | null;
}) {
  if (input.lines.length === 0) throw new AdminError("INVALID", "An invoice needs at least one line");
  const lines = input.lines.map((l) => {
    if (!Number.isSafeInteger(l.quantity) || l.quantity < 1) throw new AdminError("INVALID", "Quantity must be a whole number from 1");
    assertCents(l.unitPriceCents, "Unit price");
    if (l.unitPriceCents < 0) throw new AdminError("INVALID", "Unit price can't be negative; use a credit note");
    const amountCents = l.quantity * l.unitPriceCents;
    assertCents(amountCents, "Line amount");
    return { ...l, amountCents };
  });
  const subtotalCents = lines.reduce((s, l) => s + l.amountCents, 0);
  const discountCents = input.discount ? discountAmount(subtotalCents, input.discount) : 0;
  const afterDiscount = subtotalCents - discountCents;
  const creditCents = Math.min(Math.max(0, input.creditAvailableCents ?? 0), Math.max(0, afterDiscount));
  const taxable = Math.max(0, afterDiscount - creditCents);
  const vatCents = input.vatRateBps ? Math.round((taxable * input.vatRateBps) / 10000) : 0;
  return { lines, subtotalCents, discountCents, creditCents, vatCents, totalCents: taxable + vatCents };
}

/** Totals for an adjusted fee invoice: lines less the discount already on it, never below zero. */
export function feeInvoiceTotals(lines: ReadonlyArray<{ quantity: number; unitAmountCents: number }>, discountCents: number) {
  if (lines.length === 0) throw new AdminError("INVALID", "An invoice needs at least one line");
  let subtotalCents = 0;
  for (const l of lines) {
    if (!Number.isSafeInteger(l.quantity) || l.quantity < 1) throw new AdminError("INVALID", "Quantity must be a whole number from 1");
    assertCents(l.unitAmountCents, "Unit amount");
    if (l.unitAmountCents < 0) throw new AdminError("INVALID", "Unit amount can't be negative");
    subtotalCents += l.quantity * l.unitAmountCents;
  }
  const d = Math.min(Math.max(0, discountCents), subtotalCents);
  return { subtotalCents, discountCents: d, totalCents: subtotalCents - d };
}

/**
 * Invoices made in the admin console are numbered NXC-<year>-<6 digits>, a
 * sequence apart from renewals (NX-). Paying one opens no billing period.
 */
export function nextConsoleInvoiceNumber(year: number, last: string | null): string {
  const prefix = `NXC-${year}-`;
  const n = last && last.startsWith(prefix) ? Number(last.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(n).padStart(6, "0")}`;
}

export function isConsoleInvoice(number: string): boolean {
  return number.startsWith("NXC-");
}

/** What can still be refunded on a payment. */
export function refundableCents(amountCents: number, refunds: ReadonlyArray<{ amountCents: number; status: string }>): number {
  const taken = refunds.filter((r) => r.status !== "FAILED").reduce((s, r) => s + r.amountCents, 0);
  return Math.max(0, amountCents - taken);
}

/** Throws unless 0 < amount ≤ refundable. Returns the amount to refund (all of it when omitted). */
export function refundAmount(requested: number | undefined, refundable: number): number {
  if (refundable <= 0) throw new AdminError("CONFLICT", "Nothing left to refund");
  const amount = requested ?? refundable;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new AdminError("INVALID", "Refund must be whole cents above zero");
  if (amount > refundable) throw new AdminError("INVALID", `At most ${refundable} cents can be refunded`);
  return amount;
}

/* ------------------------------------------------------------------------- */
/* Discount codes                                                            */
/* ------------------------------------------------------------------------- */

export type DiscountPatch = {
  description?: string;
  endsAt?: string | null;
  maxRedemptions?: number | null;
  maxPerWorkspace?: number | null;
  workspaceIds?: string[];
  percentBps?: number | null;
  amountCents?: number | null;
};

/**
 * Why an edit would be refused, or null. A used code keeps its value, so
 * past redemptions and the invoices they shaped never change meaning.
 */
export function discountEditProblem(
  code: { kind: "PERCENT" | "FIXED"; redemptionCount: number; startsAt: Date },
  patch: DiscountPatch,
): string | null {
  const valueChange = patch.percentBps !== undefined || patch.amountCents !== undefined;
  if (valueChange && code.redemptionCount > 0) return "This code has been used, so its value can't change. Make a new code instead";
  if (patch.percentBps !== undefined && code.kind !== "PERCENT") return "A fixed-amount code has no percentage";
  if (patch.amountCents !== undefined && code.kind !== "FIXED") return "A percentage code has no fixed amount";
  if (patch.percentBps != null && (!Number.isInteger(patch.percentBps) || patch.percentBps < 1 || patch.percentBps > 10_000)) return "Percentage must be 0.01% to 100%";
  if (patch.amountCents != null && (!Number.isSafeInteger(patch.amountCents) || patch.amountCents <= 0)) return "Amount must be whole cents above zero";
  if (patch.maxRedemptions != null && patch.maxRedemptions < code.redemptionCount) return `It has already been used ${code.redemptionCount} times`;
  if (patch.maxPerWorkspace != null && patch.maxPerWorkspace < 1) return "The per-workspace limit must be at least 1";
  if (patch.endsAt && new Date(patch.endsAt) <= code.startsAt) return "It must end after it starts";
  return null;
}

/** Whether a workspace may redeem a code under its allow-list and per-workspace limit. */
export function discountAllowedFor(
  code: { workspaceIds: readonly string[]; maxPerWorkspace: number | null },
  workspaceId: string | null,
  usedByWorkspace: number,
): boolean {
  if (code.workspaceIds.length > 0 && (!workspaceId || !code.workspaceIds.includes(workspaceId))) return false;
  if (code.maxPerWorkspace != null && usedByWorkspace >= code.maxPerWorkspace) return false;
  return true;
}

/* ------------------------------------------------------------------------- */
/* Pricing                                                                   */
/* ------------------------------------------------------------------------- */

/** A new Tier row must start in the future and after the current row. */
export function tierAddProblem(input: { activeFrom: Date; currentFrom: Date | null; priceCents: number }, now: Date = new Date()): string | null {
  if (!Number.isSafeInteger(input.priceCents) || input.priceCents <= 0) return "Price must be whole cents above zero";
  if (input.activeFrom <= now) return "A new price must start in the future";
  if (input.currentFrom && input.activeFrom <= input.currentFrom) return "It must start after the current price";
  return null;
}

/* ------------------------------------------------------------------------- */
/* Reports                                                                   */
/* ------------------------------------------------------------------------- */

/** "YYYY-MM" in Johannesburg time (UTC+2, no DST). */
export function monthKey(d: Date): string {
  const t = new Date(d.getTime() + 2 * 60 * 60 * 1000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The last `months` month keys, oldest first, ending with now's month. */
export function lastMonths(months: number, now: Date = new Date()): string[] {
  const t = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const out: string[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

/**
 * MRR per month from paid platform invoices: each workspace's paid total in
 * the month it paid (one period is 30 days, so one invoice a month). New is
 * a workspace's first paying month; churned is the previous month's amount
 * of a workspace that paid then but not now.
 */
export function mrrSeries(paid: ReadonlyArray<{ workspaceId: string; paidAt: Date; totalCents: number }>, months: string[]) {
  const by = new Map<string, Map<string, number>>();
  const firstMonth = new Map<string, string>();
  for (const p of [...paid].sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime())) {
    const m = monthKey(p.paidAt);
    if (!firstMonth.has(p.workspaceId)) firstMonth.set(p.workspaceId, m);
    const row = by.get(m) ?? new Map<string, number>();
    row.set(p.workspaceId, (row.get(p.workspaceId) ?? 0) + p.totalCents);
    by.set(m, row);
  }
  const prevKey = (m: string) => {
    const [y, mo] = m.split("-").map(Number);
    const d = new Date(Date.UTC(y, mo - 2, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  return months.map((month) => {
    const row = by.get(month) ?? new Map<string, number>();
    const prev = by.get(prevKey(month)) ?? new Map<string, number>();
    let mrrCents = 0, newCents = 0, churnedCents = 0;
    for (const [ws, c] of row) {
      mrrCents += c;
      if (firstMonth.get(ws) === month) newCents += c;
    }
    for (const [ws, c] of prev) if (!row.has(ws)) churnedCents += c;
    return { month, mrrCents, workspaces: row.size, newCents, churnedCents };
  });
}

/** Reconciliation problems for one payment (contracts/admin.md 4.7). */
export function reconcileProblems(p: {
  purpose: string;
  status: string;
  amountCents: number;
  allocatedCents: number;
  eventCount: number;
  failedEvents: number;
  invoicePaidButPaymentFailed: boolean;
  oldestPendingRefundAt: Date | null;
}, now: Date = new Date()): string[] {
  const out: string[] = [];
  const succeeded = p.status === "SUCCEEDED" || p.status === "PARTIALLY_REFUNDED" || p.status === "REFUNDED";
  if (succeeded && p.purpose === "PARENT_CHECKOUT" && p.allocatedCents !== p.amountCents) out.push("UNALLOCATED");
  if (succeeded && p.eventCount === 0) out.push("NO_EVENT");
  if (p.failedEvents > 0) out.push("EVENT_FAILED");
  if (p.invoicePaidButPaymentFailed) out.push("STATUS_MISMATCH");
  if (p.oldestPendingRefundAt && now.getTime() - p.oldestPendingRefundAt.getTime() > 7 * DAY_MS) out.push("REFUND_PENDING_7D");
  return out;
}

/* ------------------------------------------------------------------------- */
/* Cursors and CSV                                                           */
/* ------------------------------------------------------------------------- */

export const MAX_PAGE = 200;
export const CSV_MAX_ROWS = 50_000;

export function pageLimit(limit: number | undefined): number {
  return Math.min(Math.max(Math.trunc(limit ?? 50), 1), MAX_PAGE);
}

/** Opaque keyset cursor over (time, id), newest first. */
export function encodeCursor(at: Date, id: string): string {
  return Buffer.from(JSON.stringify([at.toISOString(), id])).toString("base64url");
}

export function decodeCursor(c: string | null | undefined): { at: Date; id: string } | null {
  if (!c) return null;
  try {
    const [at, id] = JSON.parse(Buffer.from(c, "base64url").toString("utf8")) as [string, string];
    const d = new Date(at);
    if (Number.isNaN(d.getTime()) || typeof id !== "string" || !id) return null;
    return { at: d, id };
  } catch {
    return null;
  }
}

/** Rows newest first, one extra fetched: the page and the next cursor. */
export function pageOf<T extends { id: string }>(rows: T[], limit: number, at: (r: T) => Date): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return { rows: page, nextCursor: rows.length > limit && last ? encodeCursor(at(last), last.id) : null };
}

/** One CSV cell: quoted when needed, and a leading = + - @ neutralised so spreadsheets don't run it. */
export function csvCell(v: unknown): string {
  if (v == null) return "";
  let s = v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  return [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n") + "\r\n";
}

/* ------------------------------------------------------------------------- */
/* Impersonation                                                             */
/* ------------------------------------------------------------------------- */

export const IMPERSONATION_MIN_MINUTES = 5;
export const IMPERSONATION_MAX_MINUTES = 60;

/** The signed cookie value Better Auth reads (better-call's signCookieValue: value.base64(HMAC-SHA256), URI-encoded). */
export function signCookieValue(value: string, secret: string): string {
  const sig = createHmac("sha256", secret).update(value).digest("base64");
  return encodeURIComponent(`${value}.${sig}`);
}

/** The token from a signed cookie value, or null when the signature doesn't match. */
export function unsignCookieValue(signed: string, secret: string): string | null {
  let raw: string;
  try {
    raw = decodeURIComponent(signed);
  } catch {
    return null;
  }
  const dot = raw.lastIndexOf(".");
  if (dot < 1) return null;
  const value = raw.slice(0, dot);
  return signCookieValue(value, secret) === encodeURIComponent(raw) ? value : null;
}

/** An impersonation session is over at its end, or after the hard maximum from its start, whichever is first. */
export function impersonationOver(s: { createdAt: Date; expiresAt: Date }, now: Date = new Date()): boolean {
  return now >= s.expiresAt || now.getTime() - s.createdAt.getTime() > IMPERSONATION_MAX_MINUTES * 60 * 1000 + 60_000;
}

/** Field names of an action's input, never values (the impersonation audit row). */
export function inputKeys(input: unknown): string[] {
  return input && typeof input === "object" && !Array.isArray(input) ? Object.keys(input).sort().slice(0, 30) : [];
}
