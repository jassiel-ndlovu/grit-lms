/**
 * Checks the admin console's pure rules (src/features/admin/console/core.ts,
 * docs/revamp/contracts/admin.md): permission levels, self-protection,
 * confirm tokens, the deletion schedule, money arithmetic, discount edits,
 * MRR, cursors, CSV and the impersonation cookie. No database.
 *
 *   npx tsx scripts/check-admin-console.ts
 */

import {
  accountStatus, adminAllowed, adminSessionProblem, approvalDecisionProblem, approvalStatusNow, assertConfirm, ipAllowed, previewsMatch, refundNeedsApproval, csvCell, customInvoiceTotals, decodeCursor, deletionDueAt, discountAllowedFor, discountEditProblem,
  encodeCursor, feeInvoiceTotals, inputKeys, mrrSeries, pageLimit, pageOf, reconcileProblems, refundAmount,
  refundableCents, signCookieValue, suspensionActive, targetProblem, tierAddProblem, tierPriceConfirmToken, toCsv, unsignCookieValue, userConfirmToken,
  type AdminPermission,
} from "../src/features/admin/console/core";
import { permissionsFor, type NexaStaffRole } from "../src/lib/viewer-core";
import { nextInvoiceNumber } from "../src/features/payments/settlement-rules";
import { adminCapActive, aiSpendCents, blockingCap, effectiveCaps, type CapRow } from "../src/features/billing/cap-rules";
import { flagBucket, flagDecision } from "../src/features/billing/flags";
import { createHash } from "node:crypto";
import { identifierHash, ipBlocked, ipFromHeaders, isLocked, normaliseCidr, shouldLock, LOCK_THRESHOLD } from "../src/features/auth/abuse-core";
import { businessMinutesBetween, dataRequestDueAt, daysLeft, holdTargetProblem, percentile, retentionProblem, RETENTION_TYPES, runProblem, supportTimers } from "../src/features/admin/console/privacy-core";
import { announcementProblem, announcementStatus, dismissibleFor, safeLink, targetMatches } from "../src/features/notifications/announcements/core";
import {
  addMonths, agingBucket, compareSettlementDay, dayBounds, dayValue, grossChurnBps, invoiceNumberGaps, jhbDay, jhbMonth, monthEnd, monthStart,
  mrrFromLines, nrrBps, periodCloseProblem, periodIsClosed, revenueMovements,
} from "../src/features/admin/console/books-core";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
}
function throws(name: string, fn: () => unknown, code: string) {
  try {
    fn();
    check(name, "no error", code);
  } catch (e) {
    check(name, String((e as Error).message).split(":")[0], code);
  }
}

/* Permissions and staff roles (contracts/admin.md 8.1) */
const admin = (perms: string[], extra: { platformRole?: string; impersonatedBy?: unknown } = {}) =>
  ({ user: { platformRole: extra.platformRole ?? "NEXA_ADMIN" }, permissions: perms as never, impersonatedBy: extra.impersonatedBy ?? null });
const role = (r: NexaStaffRole | null) => admin(permissionsFor({ persona: "admin", membershipRole: null, workspaceKind: null, learnerPaymentVisible: false, hasActiveGuardian: false, nexaStaffRole: r }));
check("console admin may read", adminAllowed(admin(["admin.console"]), "admin.console"), true);
check("money needs admin.money", adminAllowed(admin(["admin.console"]), "admin.money"), false);
check("not NEXA_ADMIN: refused", adminAllowed(admin(["admin.console"], { platformRole: "USER" }), "admin.console"), false);
check("while impersonating: refused", adminAllowed(admin(["admin.console", "admin.money"], { impersonatedBy: { userId: "a" } }), "admin.money"), false);
check("a permission without console is refused", adminAllowed(admin(["admin.money"]), "admin.money"), false);
const may = (r: NexaStaffRole | null, p: AdminPermission) => adminAllowed(role(r), p);
check("support: accounts yes, money no", [may("SUPPORT", "admin.accounts"), may("SUPPORT", "admin.money"), may("SUPPORT", "admin.delete")], [true, false, false]);
check("finance: money, refunds, pricing; no accounts", [may("FINANCE", "admin.money"), may("FINANCE", "admin.refund"), may("FINANCE", "admin.pricing"), may("FINANCE", "admin.accounts")], [true, true, true, false]);
check("engineering: ops and impersonate; no money", [may("ENGINEERING", "admin.ops"), may("ENGINEERING", "admin.impersonate"), may("ENGINEERING", "admin.money")], [true, true, false]);
check("every role may approve", (["SUPPORT", "FINANCE", "ENGINEERING", "SUPER_ADMIN"] as const).map((r) => may(r, "admin.approve")), [true, true, true, true]);
check("only super: override, delete, merge, staff", (["SUPPORT", "FINANCE", "ENGINEERING", "SUPER_ADMIN"] as const).map((r) => [may(r, "admin.override"), may(r, "admin.delete"), may(r, "admin.merge"), may(r, "admin.staff")].every(Boolean)), [false, false, false, true]);
check("no staff role means super admin", may(null, "admin.staff"), true);
check("every role keeps the admin persona's workspace tools", (role("SUPPORT").permissions as readonly string[]).includes("members.invite"), true);

/* Admin sign-in rules (contracts/admin.md 8.2) */
check("empty allow-list allows all", ipAllowed("203.0.113.9", ""), true);
check("inside an IPv4 range", ipAllowed("203.0.113.9", "198.51.100.0/24, 203.0.113.0/24"), true);
check("outside the ranges", ipAllowed("203.0.114.1", "203.0.113.0/24"), false);
check("a bare address is /32", [ipAllowed("10.0.0.1", "10.0.0.1"), ipAllowed("10.0.0.2", "10.0.0.1")], [true, false]);
check("IPv4-mapped IPv6", ipAllowed("::ffff:10.1.2.3", "10.1.0.0/16"), true);
check("IPv6 range", [ipAllowed("2001:db8::1", "2001:db8::/32"), ipAllowed("2001:db9::1", "2001:db8::/32")], [true, false]);
check("unknown address refused when a list is set", [ipAllowed(null, "10.0.0.0/8"), ipAllowed("not-an-ip", "10.0.0.0/8")], [false, false]);
check("/0 allows every IPv4", ipAllowed("8.8.8.8", "0.0.0.0/0"), true);
const t0 = new Date("2026-12-05T08:00:00Z");
const at = (min: number) => new Date(t0.getTime() + min * 60_000);
check("fresh session ok", adminSessionProblem({ createdAt: t0, adminSeenAt: null }, {}, at(10)), null);
check("idle 31 minutes after sign-in", adminSessionProblem({ createdAt: t0, adminSeenAt: null }, {}, at(31)), "IDLE");
check("idle runs from the last console call", adminSessionProblem({ createdAt: t0, adminSeenAt: at(100) }, {}, at(125)), null);
check("older than 12 hours", adminSessionProblem({ createdAt: t0, adminSeenAt: at(12 * 60) }, {}, at(12 * 60 + 1)), "TOO_OLD");
check("custom limits", adminSessionProblem({ createdAt: t0, adminSeenAt: null }, { idleMinutes: 5 }, at(6)), "IDLE");

/* Two-person approval (contracts/admin.md 8.1) */
const req = { status: "PENDING" as const, expiresAt: at(60), requestedById: "a" };
check("another admin may decide", approvalDecisionProblem(req, "b", at(1)), null);
check("not your own request", approvalDecisionProblem(req, "a", at(1)) !== null, true);
check("expired can't be decided", [approvalDecisionProblem(req, "b", at(61)) !== null, approvalStatusNow(req, at(61))], [true, "EXPIRED"]);
check("decided can't be decided again", approvalDecisionProblem({ ...req, status: "EXECUTED" }, "b", at(1)) !== null, true);
check("refund threshold is strict", [refundNeedsApproval(500_000, 500_000), refundNeedsApproval(500_001, 500_000)], [false, true]);
check("previews compare by changes", [previewsMatch({ changes: [{ label: "x", before: 1, after: 2 }] }, { changes: [{ label: "x", before: 1, after: 2 }] }), previewsMatch({ changes: [{ label: "x", before: 1, after: 2 }] }, { changes: [{ label: "x", before: 1, after: 3 }] })], [true, false]);

/* Self-protection */
const tp = (o: Partial<Parameters<typeof targetProblem>[0]>) => targetProblem({ actorUserId: "a", targetUserId: "b", targetIsNexaAdmin: false, actorHasOverride: false, action: "suspend", ...o });
check("may suspend someone else", tp({}), null);
check("not yourself", tp({ targetUserId: "a" }) !== null, true);
check("'other' on yourself is fine", tp({ targetUserId: "a", action: "other" }), null);
check("another admin needs override", tp({ targetIsNexaAdmin: true }) !== null, true);
check("another admin with override", tp({ targetIsNexaAdmin: true, actorHasOverride: true }), null);
check("admins can't be impersonated", tp({ targetIsNexaAdmin: true, actorHasOverride: true, action: "impersonate" }) !== null, true);

/* Confirm tokens */
check("email is the token", userConfirmToken({ email: "a@b.co", username: "ab", emailIsPlaceholder: false }), "a@b.co");
check("placeholder email: username", userConfirmToken({ email: "x@placeholder", username: "ab", emailIsPlaceholder: true }), "ab");
check("tier token", tierPriceConfirmToken("PLUS", 15900), "PLUS 15900");
check("confirm trims and ignores case", (() => { assertConfirm("  A@B.co ", "a@b.co"); return "ok"; })(), "ok");
throws("confirm mismatch", () => assertConfirm("a@b.c", "a@b.co"), "CONFIRM_MISMATCH");
throws("confirm missing", () => assertConfirm(undefined, "x"), "CONFIRM_MISMATCH");

/* Suspension and deletion schedule */
const now = new Date("2026-12-05T10:00:00Z");
check("open-ended suspension", suspensionActive({ suspendedAt: now, suspendedUntil: null }, now), true);
check("suspension ended", suspensionActive({ suspendedAt: new Date("2026-12-01"), suspendedUntil: new Date("2026-12-04") }, now), false);
check("not suspended", suspensionActive({ suspendedAt: null, suspendedUntil: null }, now), false);
check("deletion due after 30 days", deletionDueAt(new Date("2026-12-01T00:00:00Z"), 30).toISOString(), "2026-12-31T00:00:00.000Z");
const st = { deletedAt: null, deletionRequestedAt: null, suspendedAt: null, suspendedUntil: null, emailConfirmed: true, emailIsPlaceholder: false };
check("status active", accountStatus(st, now), "active");
check("status deletion beats suspension", accountStatus({ ...st, deletionRequestedAt: now, suspendedAt: now }, now), "deletion_scheduled");
check("status deleted first", accountStatus({ ...st, deletedAt: now, deletionRequestedAt: now }, now), "deleted");
check("status unverified", accountStatus({ ...st, emailConfirmed: false }, now), "unverified");
check("placeholder email isn't unverified", accountStatus({ ...st, emailConfirmed: false, emailIsPlaceholder: true }, now), "active");

/* Money */
const t = customInvoiceTotals({ lines: [{ description: "Setup", quantity: 2, unitPriceCents: 50_000 }, { description: "Training", quantity: 1, unitPriceCents: 20_000 }], discount: { kind: "PERCENT", percentBps: 1000, amountCents: null }, vatRateBps: 1500 });
check("custom invoice totals", [t.subtotalCents, t.discountCents, t.vatCents, t.totalCents], [120_000, 12_000, 16_200, 124_200]);
const t2 = customInvoiceTotals({ lines: [{ description: "x", quantity: 1, unitPriceCents: 10_000 }], discount: { kind: "FIXED", percentBps: null, amountCents: 50_000 }, creditAvailableCents: 5_000, vatRateBps: null });
check("fixed discount never below zero", [t2.discountCents, t2.creditCents, t2.totalCents], [10_000, 0, 0]);
throws("no lines", () => customInvoiceTotals({ lines: [], vatRateBps: null }), "INVALID");
throws("negative unit price", () => customInvoiceTotals({ lines: [{ description: "x", quantity: 1, unitPriceCents: -1 }], vatRateBps: null }), "INVALID");
throws("fractional cents", () => customInvoiceTotals({ lines: [{ description: "x", quantity: 1, unitPriceCents: 10.5 }], vatRateBps: null }), "INVALID");
check("fee invoice totals", feeInvoiceTotals([{ quantity: 4, unitAmountCents: 25_000 }], 30_000), { subtotalCents: 100_000, discountCents: 30_000, totalCents: 70_000 });
check("fee discount capped", feeInvoiceTotals([{ quantity: 1, unitAmountCents: 1_000 }], 5_000).totalCents, 0);
check("first invoice number", nextInvoiceNumber(2026, null), "NX-2026-000001");
check("next invoice number, no gap", nextInvoiceNumber(2026, "NX-2026-000041"), "NX-2026-000042");
check("new year restarts", nextInvoiceNumber(2027, "NX-2026-000041"), "NX-2027-000001");
check("refundable ignores failed", refundableCents(10_000, [{ amountCents: 3_000, status: "PROCESSED" }, { amountCents: 5_000, status: "FAILED" }, { amountCents: 1_000, status: "PENDING" }]), 6_000);
check("full refund by default", refundAmount(undefined, 6_000), 6_000);
throws("refund above refundable", () => refundAmount(6_001, 6_000), "INVALID");
throws("nothing left", () => refundAmount(1, 0), "CONFLICT");
throws("zero refund", () => refundAmount(0, 100), "INVALID");

/* Discount codes */
const used = { kind: "PERCENT" as const, redemptionCount: 3, startsAt: new Date("2026-01-01") };
check("used code: value locked", discountEditProblem(used, { percentBps: 2000 }) !== null, true);
check("used code: description fine", discountEditProblem(used, { description: "Winter" }), null);
check("limit below uses refused", discountEditProblem(used, { maxRedemptions: 2 }) !== null, true);
check("unused code: value may change", discountEditProblem({ ...used, redemptionCount: 0 }, { percentBps: 2000 }), null);
check("percent on fixed refused", discountEditProblem({ ...used, kind: "FIXED", redemptionCount: 0 }, { percentBps: 2000 }) !== null, true);
check("end before start refused", discountEditProblem(used, { endsAt: "2025-12-31" }) !== null, true);
check("allow-list blocks others", discountAllowedFor({ workspaceIds: ["w1"], maxPerWorkspace: null }, "w2", 0), false);
check("allow-list lets in", discountAllowedFor({ workspaceIds: ["w1"], maxPerWorkspace: null }, "w1", 0), true);
check("per-workspace limit", discountAllowedFor({ workspaceIds: [], maxPerWorkspace: 1 }, "w1", 1), false);
check("no limits", discountAllowedFor({ workspaceIds: [], maxPerWorkspace: null }, null, 9), true);

/* Pricing */
check("tier in the past refused", tierAddProblem({ activeFrom: new Date("2026-12-01"), currentFrom: null, priceCents: 100 }, now) !== null, true);
check("tier before current refused", tierAddProblem({ activeFrom: new Date("2027-01-01"), currentFrom: new Date("2027-02-01"), priceCents: 100 }, now) !== null, true);
check("tier ok", tierAddProblem({ activeFrom: new Date("2027-01-01"), currentFrom: new Date("2026-01-01"), priceCents: 100 }, now), null);

/* MRR */
const series = mrrSeries([
  { workspaceId: "a", paidAt: new Date("2026-10-05T10:00:00Z"), totalCents: 100 },
  { workspaceId: "a", paidAt: new Date("2026-11-05T10:00:00Z"), totalCents: 100 },
  { workspaceId: "b", paidAt: new Date("2026-10-07T10:00:00Z"), totalCents: 50 },
  { workspaceId: "c", paidAt: new Date("2026-11-30T23:00:00Z"), totalCents: 70 }, // 1 December in Johannesburg
], ["2026-10", "2026-11", "2026-12"]);
check("mrr series", series.map((s) => [s.month, s.mrrCents, s.newCents, s.churnedCents]), [["2026-10", 150, 150, 0], ["2026-11", 100, 0, 50], ["2026-12", 70, 70, 100]]);

/* Reconciliation */
const rp = { purpose: "PARENT_CHECKOUT", status: "SUCCEEDED", amountCents: 100, allocatedCents: 100, eventCount: 1, failedEvents: 0, invoicePaidButPaymentFailed: false, oldestPendingRefundAt: null };
check("clean payment", reconcileProblems(rp, now), []);
check("problems", reconcileProblems({ ...rp, allocatedCents: 90, eventCount: 0, oldestPendingRefundAt: new Date("2026-11-01") }, now), ["UNALLOCATED", "NO_EVENT", "REFUND_PENDING_7D"]);

/* Paging and CSV */
check("page limit clamps", [pageLimit(undefined), pageLimit(0), pageLimit(5000)], [50, 1, 200]);
const cur = encodeCursor(now, "id1");
check("cursor round trip", decodeCursor(cur), { at: now, id: "id1" });
check("bad cursor", decodeCursor("not-a-cursor"), null);
const rows = [1, 2, 3].map((i) => ({ id: `r${i}`, at: new Date(now.getTime() - i * 1000) }));
const pg = pageOf(rows, 2, (r) => r.at);
check("page has next", [pg.rows.length, decodeCursor(pg.nextCursor)?.id], [2, "r2"]);
check("last page", pageOf(rows, 3, (r) => r.at).nextCursor, null);
check("csv quotes", csvCell('a,"b"'), '"a,""b"""');
check("csv formula neutralised", csvCell("=HYPERLINK(1)").startsWith("'") || csvCell("=HYPERLINK(1)").startsWith("\"'"), true);
check("csv null empty", csvCell(null), "");
check("csv lines", toCsv(["a", "b"], [[1, "x"]]), "a,b\r\n1,x\r\n");

/* The books (8.5 to 8.8) */
check("Johannesburg month runs two hours ahead of UTC", jhbMonth(new Date("2026-11-30T22:30:00Z")), "2026-12");
check("Johannesburg day", [jhbDay(new Date("2026-12-05T21:59:00Z")), jhbDay(new Date("2026-12-05T22:00:00Z"))], ["2026-12-05", "2026-12-06"]);
check("month bounds", [monthStart("2026-12").toISOString(), monthEnd("2026-12").toISOString()], ["2026-11-30T22:00:00.000Z", "2026-12-31T22:00:00.000Z"]);
check("add months across years", [addMonths("2026-12", 1), addMonths("2026-01", -1), addMonths("2026-05", -12)], ["2027-01", "2025-12", "2025-05"]);
check("day bounds and stored value", [dayBounds("2026-12-05").start.toISOString(), dayValue("2026-12-05").toISOString()], ["2026-12-04T22:00:00.000Z", "2026-12-05T00:00:00.000Z"]);
let badDay = false;
try { dayBounds("2026-02-30"); } catch { badDay = true; }
check("no such day", badDay, true);
check("can't close a month before it ends", periodCloseProblem({ month: "2026-12", now: new Date("2026-12-31T21:59:00Z"), drafts: 0 }), "NOT_ENDED");
check("can close after", periodCloseProblem({ month: "2026-12", now: new Date("2026-12-31T22:00:00Z"), drafts: 0 }), null);
check("drafts block closing", periodCloseProblem({ month: "2026-11", now: t0, drafts: 2 }), "HAS_DRAFTS");
check("closed, reopened, closed again", [periodIsClosed(null), periodIsClosed({ closedAt: at(0), reopenedAt: null }), periodIsClosed({ closedAt: at(0), reopenedAt: at(5) }), periodIsClosed({ closedAt: at(10), reopenedAt: at(5) })], [false, true, false, true]);
check("number gaps", invoiceNumberGaps(2026, ["NX-2026-000001", "NX-2026-000002", "NX-2026-000005", "NX-2025-000003", "junk"]), { first: "NX-2026-000001", last: "NX-2026-000005", count: 3, gaps: ["NX-2026-000003", "NX-2026-000004"] });
check("no numbers", invoiceNumberGaps(2027, []), { first: null, last: null, count: 0, gaps: [] });
const L = (kind: string, amountCents: number, quantity = 1, tierKey: string | null = null) => ({ kind, amountCents, quantity, tierKey });
check("mrr: seats and add-ons less discount; no catch-up or VAT", mrrFromLines([L("ADVANCE", 10_000, 10, "CORE"), L("ADVANCE", 6_000, 3, "PLUS"), L("ADDON", 2_000), L("DISCOUNT", -1_000), L("CATCH_UP", 500), L("VAT", 2_500)]), { mrrCents: 17_000, tierMix: { CORE: 10, PLUS: 3 } });
check("mrr: a waived invoice is 0", mrrFromLines([L("ADVANCE", 10_000, 5, "CORE"), L("VAT", 1_500), L("COMP", -11_500)]).mrrCents, 0);
const M = (o: Record<string, number>) => new Map(Object.entries(o));
check("movements", revenueMovements(M({ a: 100, b: 100, c: 100, d: 100 }), M({ a: 150, b: 60, c: 100, e: 40, f: 70 }), new Set(["f"])), { newCents: 40, expansionCents: 50, contractionCents: 40, churnCents: 100, reactivationCents: 70 });
check("nrr", [nrrBps(M({ a: 100, b: 100 }), M({ a: 150, c: 500 })), nrrBps(M({}), M({ a: 1 }))], [7_500, null]);
check("gross churn", [grossChurnBps(400, { churnCents: 100, contractionCents: 40 }), grossChurnBps(0, { churnCents: 0, contractionCents: 0 })], [3_500, null]);
const asOf = new Date("2026-12-05T10:00:00Z");
const ago = (d: number) => new Date(asOf.getTime() - d * 86_400_000);
check("aging buckets", [agingBucket(new Date("2026-12-06T00:00:00Z"), asOf), agingBucket(ago(0), asOf), agingBucket(ago(30), asOf), agingBucket(ago(31), asOf), agingBucket(ago(61), asOf), agingBucket(ago(91), asOf)], [null, "0-30", "0-30", "31-60", "61-90", "90+"]);
const day5 = dayBounds("2026-12-05");
const inDay = new Date("2026-12-05T10:00:00Z");
const P = (reference: string, status: string, amountCents: number, feeCents: number | null = null, paidAt: Date | null = inDay) => ({ reference, status, amountCents, feeCents, paidAt });
const Lp = (reference: string, status: string, amountCents: number, feeCents: number | null = null, paidAt: Date | null = inDay) => ({ id: `p-${reference}`, reference, status, amountCents, feeCents, paidAt });
const found = compareSettlementDay(day5, [
  P("nx-ok", "success", 1000, 30), P("nx-missing", "success", 500), P("nx-amount", "success", 900), P("nx-fee", "success", 1000, 35), P("nx-pending", "success", 700),
  P("nx-failed", "failed", 400), P("other-integration", "success", 999), P("nx-yesterday", "success", 100, null, new Date("2026-12-04T10:00:00Z")),
], [
  Lp("nx-ok", "SUCCEEDED", 1000, 30), Lp("nx-amount", "SUCCEEDED", 1000), Lp("nx-fee", "SUCCEEDED", 1000, 30), Lp("nx-pending", "PENDING", 700, null, null),
  Lp("nx-failed", "SUCCEEDED", 400), Lp("nx-gone", "REFUNDED", 300),
]);
check("settlement findings", found.map((f) => `${f.kind}:${f.reference}`).sort(), [
  "AMOUNT_MISMATCH:nx-amount", "FEE_MISMATCH:nx-fee", "MISSING_LOCAL:nx-missing", "MISSING_PROVIDER:nx-gone", "STATUS_MISMATCH:nx-failed", "STATUS_MISMATCH:nx-pending",
]);

/* Usage (8.3, 8.4, 8.11) */
const cap = (source: CapRow["source"], limitQuantity: number, extra: Partial<CapRow> = {}): CapRow => ({ meter: "AI_MARKS", limitQuantity, hardStop: true, source, until: null, ...extra });
const own = [cap("TUTOR", 100), cap("TRIAL", 50)];
check("own caps apply without an admin cap", effectiveCaps(own, "AI_MARKS", t0).length, 2);
check("lowest hard stop blocks", blockingCap(own, "AI_MARKS", t0, true)?.limitQuantity, 50);
check("own caps don't block with billing off", blockingCap([cap("TUTOR", 100)], "AI_MARKS", t0, false), null);
check("the trial's AI limits block with billing off", blockingCap([cap("TRIAL", 50)], "AI_MARKS", t0, false)?.limitQuantity, 50);
check("the trial's student limit doesn't block with billing off", blockingCap([cap("TRIAL", 20, { meter: "ACTIVE_STUDENTS" })], "ACTIVE_STUDENTS", t0, false), null);
const raised = [...own, cap("ADMIN", 500)];
check("an admin cap overrides, even upwards", [effectiveCaps(raised, "AI_MARKS", t0).length, blockingCap(raised, "AI_MARKS", t0, true)?.limitQuantity], [1, 500]);
check("an admin cap blocks with billing off", blockingCap(raised, "AI_MARKS", t0, false)?.source, "ADMIN");
const lapsed = [...own, cap("ADMIN", 500, { until: at(-1) })];
check("a lapsed admin cap gives way", [adminCapActive(lapsed[2], t0), blockingCap(lapsed, "AI_MARKS", t0, true)?.limitQuantity], [false, 50]);
check("an alert-only admin cap stops nothing", blockingCap([...own, cap("ADMIN", 10, { hardStop: false })], "AI_MARKS", t0, true), null);
check("other meters are separate", effectiveCaps(raised, "STORAGE_MB", t0), []);
check("AI spend in rand cents", [aiSpendCents(1_000_000, 18.5, 0), aiSpendCents(0, 18.5, 2_500), aiSpendCents(500_000, 20, 1_000)], [1850, 3, 1001]);
check("flag bucket is stable and in range", [flagBucket("ai-assist", "ws1") === flagBucket("ai-assist", "ws1"), flagBucket("ai-assist", "ws1") >= 0 && flagBucket("ai-assist", "ws1") < 10_000], [true, true]);
check("flag bucket is the first 4 bytes of SHA-256", flagBucket("k", "w"), createHash("sha256").update("k:w").digest().readUInt32BE(0) % 10_000);
check("no flag: on", flagDecision(null, null, "k", "w"), { on: true, why: "none" });
check("killed beats an override", flagDecision({ killed: true, rolloutBps: 10_000 }, true, "k", "w"), { on: false, why: "killed" });
check("override decides", [flagDecision({ killed: false, rolloutBps: 0 }, true, "k", "w"), flagDecision({ killed: false, rolloutBps: 10_000 }, false, "k", "w")], [{ on: true, why: "override" }, { on: false, why: "override" }]);
check("rollout 0 and 100%", [flagDecision({ killed: false, rolloutBps: 0 }, null, "k", "w").on, flagDecision({ killed: false, rolloutBps: 10_000 }, null, "k", "w").on], [false, true]);
const share = Array.from({ length: 2000 }, (_, i) => flagDecision({ killed: false, rolloutBps: 2_500 }, null, "k", `ws${i}`).on).filter(Boolean).length;
check("a 25% rollout reaches about a quarter", share > 400 && share < 600, true);

/* Sign-in abuse (8.10) */
check("lock at the threshold", [shouldLock(LOCK_THRESHOLD - 1), shouldLock(LOCK_THRESHOLD)], [false, true]);
check("locked only while in the future", [isLocked(null), isLocked(new Date(Date.now() + 60_000)), isLocked(new Date(Date.now() - 60_000))], [false, true, false]);
check("identifier hash ignores case and spaces", identifierHash(" A@B.com ", "s") === identifierHash("a@b.com", "s"), true);
check("identifier hash is keyed", identifierHash("a@b.com", "s") === identifierHash("a@b.com", "t"), false);
check("identifier hash never holds the identifier", identifierHash("a@b.com", "s").includes("a@b"), false);
check("blocked range", [ipBlocked("203.0.113.9", ["203.0.113.0/24"]), ipBlocked("203.0.114.9", ["203.0.113.0/24"]), ipBlocked("10.0.0.1", ["10.0.0.1"])], [true, false, true]);
check("nothing blocked: never blocked", [ipBlocked("1.2.3.4", []), ipBlocked(null, ["1.2.3.4"])], [false, false]);
check("normalise cidr", [normaliseCidr(" 203.0.113.0/24 "), normaliseCidr("10.0.0.1"), normaliseCidr("::1/128")], ["203.0.113.0/24", "10.0.0.1", "::1/128"]);
check("refuse bad cidr and /0", [normaliseCidr("0.0.0.0/0"), normaliseCidr("1.2.3.4/33"), normaliseCidr("nope"), normaliseCidr("1.2.3.4/x")], [null, null, null, null]);
check("ip from headers", [ipFromHeaders(new Headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" })), ipFromHeaders(new Headers({ "x-real-ip": "3.3.3.3" })), ipFromHeaders(new Headers())], ["1.1.1.1", "3.3.3.3", null]);

/* Announcements (8.9) */
const aud = { persona: "staff", workspaceIds: ["w1"], branchIds: ["b1"], tierKeys: ["PRO"] };
const none = { personas: [], workspaceIds: [], branchIds: [], tierKeys: [] };
check("empty targets match everyone", targetMatches(none, aud), true);
check("targets combine with AND", [targetMatches({ ...none, personas: ["staff"], workspaceIds: ["w1"] }, aud), targetMatches({ ...none, personas: ["staff"], workspaceIds: ["w2"] }, aud)], [true, false]);
check("any match within a target", targetMatches({ ...none, tierKeys: ["CORE", "PRO"] }, aud), true);
check("persona miss", targetMatches({ ...none, personas: ["learner", "guardian"] }, aud), false);
const at0 = new Date("2026-12-05T10:00:00Z"), hr = (n: number) => new Date(at0.getTime() + n * 3_600_000);
check("announcement status", [announcementStatus({ startsAt: hr(1), endsAt: hr(2), archivedAt: null }, at0), announcementStatus({ startsAt: hr(-1), endsAt: hr(1), archivedAt: null }, at0), announcementStatus({ startsAt: hr(-2), endsAt: at0, archivedAt: null }, at0), announcementStatus({ startsAt: hr(-1), endsAt: hr(1), archivedAt: at0 }, at0)], ["scheduled", "live", "ended", "archived"]);
check("safe links", [safeLink(null), safeLink("/dashboard"), safeLink("//evil.example"), safeLink("https://x.example"), safeLink("http://x.example"), safeLink("javascript:alert(1)")], [true, true, false, true, false, false]);
check("announcement problems", [
  announcementProblem({ startsAt: hr(0), endsAt: hr(1), personas: ["staff"] }),
  announcementProblem({ startsAt: hr(1), endsAt: hr(1), personas: [] }),
  announcementProblem({ startsAt: hr(0), endsAt: hr(24 * 400), personas: [] }),
  announcementProblem({ startsAt: hr(0), endsAt: hr(1), linkUrl: "http://x", personas: [] }),
  announcementProblem({ startsAt: hr(0), endsAt: hr(1), personas: ["robot"] }),
], [null, "It must end after it starts", "At most a year long", "The link must be an https address or a path in the app", "Unknown audience"]);
check("maintenance can't be closed", [dismissibleFor("MAINTENANCE", true), dismissibleFor("INFO", true), dismissibleFor("WARNING", false)], [false, true, false]);

/* Privacy and support (8.12 to 8.14) */
const rcv = new Date("2026-12-01T10:00:00Z");
check("data request due in 30 days", dataRequestDueAt(rcv).toISOString(), "2026-12-31T10:00:00.000Z");
check("days left", [daysLeft(dataRequestDueAt(rcv), rcv), daysLeft(rcv, new Date("2026-12-02T10:00:00Z"))], [30, -1]);
check("run needs verification unless self", [runProblem({ status: "RECEIVED", verifiedAt: null, via: "EMAIL" }), runProblem({ status: "IN_PROGRESS", verifiedAt: null, via: "SELF" }), runProblem({ status: "IN_PROGRESS", verifiedAt: rcv, via: "SUPPORT" })], ["Verify the person first", null, null]);
check("closed requests can't run", [runProblem({ status: "DONE", verifiedAt: rcv, via: "SELF" }), runProblem({ status: "REFUSED", verifiedAt: rcv, via: "SELF" })], ["It is done", "It is refused"]);
check("retention minimums", [retentionProblem("payment_events", 365), retentionProblem("payment_events", 1826), retentionProblem("audit_log", 100), retentionProblem("nope", 30), retentionProblem("job_runs", 14.5)], ["Keep it at least 1826 days", null, "Keep it at least 1826 days", "Unknown data type", "Give a whole number of days"]);
check("every retention default meets its minimum", RETENTION_TYPES.every((t) => t.defaultDays >= t.minimumDays), true);
check("hold targets one thing", [holdTargetProblem({ userId: "u" }), holdTargetProblem({ workspaceId: "w" }), holdTargetProblem({}), holdTargetProblem({ userId: "u", workspaceId: "w" })], [null, null, "Give an account or a workspace, not both", "Give an account or a workspace, not both"]);
// 2026-12-07 is a Monday. 08:00 SAST is 06:00 UTC.
const sast = (d: string, h: number, m = 0) => new Date(`${d}T${String(h - 2).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);
check("business minutes within a day", businessMinutesBetween(sast("2026-12-07", 9), sast("2026-12-07", 10, 30)), 90);
check("business minutes skip the night", businessMinutesBetween(sast("2026-12-07", 16), sast("2026-12-08", 9)), 120);
check("business minutes skip the weekend", businessMinutesBetween(sast("2026-12-11", 16), sast("2026-12-14", 9)), 120);
check("business minutes outside hours", businessMinutesBetween(sast("2026-12-12", 10), sast("2026-12-13", 15)), 0);
check("a reply within a business day is no breach", supportTimers({ createdAt: sast("2026-12-07", 9), firstStaffReplyAt: sast("2026-12-07", 15), closedAt: null, status: "ANSWERED", timersFrom: null }, sast("2026-12-08", 9)), { firstReplyMinutes: 360, resolveMinutes: null, breached: false });
check("no reply after a business day breaches", supportTimers({ createdAt: sast("2026-12-07", 9), firstStaffReplyAt: null, closedAt: null, status: "OPEN", timersFrom: null }, sast("2026-12-08", 10)).breached, true);
check("resolve over 5 business days breaches", supportTimers({ createdAt: sast("2026-12-07", 9), firstStaffReplyAt: sast("2026-12-07", 10), closedAt: sast("2026-12-14", 10), status: "CLOSED", timersFrom: null }).breached, true);
check("percentile", [percentile([], 50), percentile([5, 1, 3], 50), percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)], [null, 3, 9]);

/* Impersonation cookie */
const signed = signCookieValue("token123", "secret");
check("cookie round trip", unsignCookieValue(signed, "secret"), "token123");
check("wrong secret", unsignCookieValue(signed, "other"), null);
check("tampered", unsignCookieValue(signed.replace("token123", "token124"), "secret"), null);
check("input keys only", inputKeys({ password: "x", nested: { a: 1 }, b: 2 }), ["b", "nested", "password"]);

console.log(failures === 0 ? "\nAll admin console checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
