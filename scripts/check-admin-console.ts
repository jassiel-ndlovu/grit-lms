/**
 * Checks the admin console's pure rules (src/features/admin/console/core.ts,
 * docs/revamp/contracts/admin.md): permission levels, self-protection,
 * confirm tokens, the deletion schedule, money arithmetic, discount edits,
 * MRR, cursors, CSV and the impersonation cookie. No database.
 *
 *   npx tsx scripts/check-admin-console.ts
 */

import {
  accountStatus, adminLevelAllowed, assertConfirm, csvCell, customInvoiceTotals, decodeCursor, deletionDueAt, discountAllowedFor, discountEditProblem,
  encodeCursor, feeInvoiceTotals, inputKeys, isConsoleInvoice, mrrSeries, nextConsoleInvoiceNumber, pageLimit, pageOf, reconcileProblems, refundAmount,
  refundableCents, signCookieValue, suspensionActive, targetProblem, tierAddProblem, tierPriceConfirmToken, toCsv, unsignCookieValue, userConfirmToken,
} from "../src/features/admin/console/core";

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

/* Permission levels */
const admin = (perms: string[], extra: { platformRole?: string; impersonatedBy?: unknown } = {}) =>
  ({ user: { platformRole: extra.platformRole ?? "NEXA_ADMIN" }, permissions: perms as never, impersonatedBy: extra.impersonatedBy ?? null });
check("console admin may read", adminLevelAllowed(admin(["admin.console"]), "read"), true);
check("console admin may write", adminLevelAllowed(admin(["admin.console"]), "write"), true);
check("destructive needs admin.override", adminLevelAllowed(admin(["admin.console"]), "destructive"), false);
check("override admin may destroy", adminLevelAllowed(admin(["admin.console", "admin.override"]), "destructive"), true);
check("impersonate needs admin.impersonate", adminLevelAllowed(admin(["admin.console", "admin.override"]), "impersonate"), false);
check("not NEXA_ADMIN: refused", adminLevelAllowed(admin(["admin.console"], { platformRole: "USER" }), "read"), false);
check("while impersonating: refused", adminLevelAllowed(admin(["admin.console"], { impersonatedBy: { userId: "a" } }), "read"), false);
check("override alone is not console", adminLevelAllowed(admin(["admin.override"]), "destructive"), false);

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
check("first console number", nextConsoleInvoiceNumber(2026, null), "NXC-2026-000001");
check("next console number", nextConsoleInvoiceNumber(2026, "NXC-2026-000041"), "NXC-2026-000042");
check("new year restarts", nextConsoleInvoiceNumber(2027, "NXC-2026-000041"), "NXC-2027-000001");
check("console invoice", [isConsoleInvoice("NXC-2026-000001"), isConsoleInvoice("NX-2026-000001")], [true, false]);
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
