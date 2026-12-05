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

/* Impersonation cookie */
const signed = signCookieValue("token123", "secret");
check("cookie round trip", unsignCookieValue(signed, "secret"), "token123");
check("wrong secret", unsignCookieValue(signed, "other"), null);
check("tampered", unsignCookieValue(signed.replace("token123", "token124"), "secret"), null);
check("input keys only", inputKeys({ password: "x", nested: { a: 1 }, b: 2 }), ["b", "nested", "password"]);

console.log(failures === 0 ? "\nAll admin console checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
