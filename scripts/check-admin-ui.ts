/**
 * Check the admin console's pure UI rules: npx tsx scripts/check-admin-ui.ts
 *
 * URL filters, CSV escaping, the action dialog's rules (reason, typed
 * confirmation, undo line), A's action results, routes and tabs, the
 * palette's extra links, the accounts filters, the home's attention list
 * and the impersonation timer. No database, no browser.
 */

import { ACCOUNT_FILTERS, accountQueryInput, exportHref } from "../src/components/admin/accounts/account-labels";
import { actionOutcome, isPendingText, pendingApproval, splitServerError } from "../src/components/admin/action-result";
import { adminPermsOf, staffRoleLabel } from "../src/components/admin/admin-perms";
import { csvCell, csvFileName, toCsv } from "../src/components/admin/csv";
import { canSubmit, confirmMatches, reasonProblem, undoLine, type ActionPreview } from "../src/components/admin/dialog-rules";
import { attentionItems, type PlatformKpis } from "../src/components/admin/home-rules";
import { minutesLeft } from "../src/components/admin/impersonation-time";
import { SETTLEMENT_FILTERS, bpsPercent, closeBlocker, dayBefore, isVatNumber, monthsBetween, percentToBps } from "../src/components/admin/money/books-labels";
import { capWords, editBlocker, emptyLine, invoiceActionsFor, linesToDrafts, linesTotal, meterLabel, readCap, readLimit, readLines, readMeterCap } from "../src/components/admin/money/invoice-labels";
import { aiFeatureLabel, compactCount, usd } from "../src/components/admin/ops/ai-labels";
import { flagState, rolloutToBps } from "../src/components/admin/ops/flag-labels";
import { DUNNING_FILTERS, PLATFORM_INVOICE_FILTERS, RECONCILE_PROBLEM, daysPastDue, endOfDay, fillBuckets, moneyExportHref, randToCents, saBucket, statusOf, yesNo } from "../src/components/admin/money/money-labels";
import { scheduleWords, untilExclusive, waitWords } from "../src/components/admin/ops/ops-labels";
import { ACCOUNT_TABS, ADMIN_SECTIONS, adminPaletteLinks, adminRoutes, adminSectionFor, pickTab } from "../src/components/admin/routes";
import { businessWords, completionWords, daysLeftWords, drNextSteps, keepWords, readAssignee } from "../src/components/admin/privacy/privacy-labels";
import { agentWords, audienceWords, badIds, cidrProblem, concernOf, isoToSast, readIds, sastToIso, SIGNIN_FILTERS } from "../src/components/admin/safety/safety-labels";
import { APPROVAL_FILTERS, approvalActionLabel, previewValue, toActionPreview } from "../src/components/admin/team/team-labels";
import { hasFilters, readFilters, withFilters } from "../src/components/admin/url-state";
import { workspaceQueryInput, WORKSPACE_FILTERS } from "../src/components/admin/workspaces/workspace-labels";

let failures = 0;
function check(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
  if (!ok) console.log(`        got:  ${JSON.stringify(got)}\n        want: ${JSON.stringify(want)}`);
}

// --- URL filters -----------------------------------------------------------
const spec = { q: { kind: "text", max: 5 }, status: { kind: "enum", values: ["active", "suspended"] }, from: { kind: "date" }, id: { kind: "id" } } as const;
check("filters: valid values kept, text trimmed and capped", readFilters({ q: "  abcdefgh ", status: "active", from: "2026-12-01", id: "ck_123-x" }, spec), { q: "abcde", status: "active", from: "2026-12-01", id: "ck_123-x" });
check("filters: unknown enum, bad date and bad id dropped", readFilters({ status: "admin", from: "1 Dec", id: "a b" }, spec), { q: undefined, status: undefined, from: undefined, id: undefined });
check("filters: arrays take the first value", readFilters({ status: ["suspended", "active"] }, spec).status, "suspended");
check("withFilters: changing a filter drops the cursor", withFilters("/x", { q: "a", cursor: "c1" }, { status: "active" }), "/x?q=a&status=active");
check("withFilters: paging keeps the filters", withFilters("/x", { q: "a" }, { cursor: "c2" }), "/x?cursor=c2&q=a");
check("withFilters: empty string removes a key", withFilters("/x", { q: "a", status: "active" }, { status: "" }), "/x?q=a");
check("withFilters: first page", withFilters("/x", { q: "a", cursor: "c2" }, { cursor: undefined }), "/x?q=a");
check("hasFilters ignores the cursor", [hasFilters({ cursor: "c" }), hasFilters({ q: "a" })], [false, true]);

// --- CSV -------------------------------------------------------------------
check("csv: quotes commas, quotes and newlines", [csvCell("a,b"), csvCell('say "hi"'), csvCell("two\nlines")], ['"a,b"', '"say ""hi"""', '"two\nlines"']);
check("csv: formula cells are defused", [csvCell("=SUM(A1)"), csvCell("+27 82"), csvCell("-5"), csvCell("@cmd")], ["'=SUM(A1)", "'+27 82", "'-5", "'@cmd"]);
check("csv: numbers stay numbers (a negative amount isn't a formula)", csvCell(-1250), "-1250");
check("csv: null and undefined are empty", [csvCell(null), csvCell(undefined), csvCell(false)], ["", "", "false"]);
check(
  "csv: BOM, header, CRLF",
  toCsv([{ a: 1, b: "x" }], [{ header: "A", value: (r) => r.a }, { header: "B", value: (r) => r.b }]),
  "﻿A,B\r\n1,x\r\n",
);
check("csv: file name", csvFileName("Audit log!", new Date("2026-12-05T10:00:00Z")), "audit-log-2026-12-05.csv");

// --- Dialog rules ----------------------------------------------------------
const p = (x: Partial<ActionPreview> = {}): ActionPreview => ({ changes: [], undoable: true, warnings: [], ...x });
check("reason required", reasonProblem("  ") !== null, true);
check("reason too short", reasonProblem("ab") !== null, true);
check("reason fine", reasonProblem("Asked by the owner, ticket 41"), null);
check("reason too long", reasonProblem("x".repeat(501)) !== null, true);
check("confirm: no token means nothing to type", confirmMatches(undefined, ""), true);
check("confirm: exact, trimmed", [confirmMatches("a@b.co", " a@b.co "), confirmMatches("a@b.co", "A@b.co")], [true, false]);
check("submit needs a preview", canSubmit({ preview: null, reason: "good reason", typed: "", busy: false }), false);
check("submit needs the typed token", canSubmit({ preview: p({ confirmText: "slug" }), reason: "good reason", typed: "slu", busy: false }), false);
check("submit ok", canSubmit({ preview: p({ confirmText: "slug" }), reason: "good reason", typed: "slug", busy: false }), true);
check("submit blocked while busy", canSubmit({ preview: p(), reason: "good reason", typed: "", busy: true }), false);
check("undo line: can't be undone", undoLine({ undoable: false, undoHint: "There is no restore." }), "This can't be undone. There is no restore.");
check("undo line: undoable with hint", undoLine({ undoable: true, undoHint: "Unsuspend from this page." }), "You can undo this: unsuspend from this page.");
check("undo line: undoable", undoLine({ undoable: true }), "You can undo this later.");

// --- A's action results ----------------------------------------------------
check("server error split", splitServerError("CONFLICT: Transfer ownership first."), { code: "CONFLICT", message: "Transfer ownership first." });
check("server error without a code", splitServerError("Oops"), { code: null, message: "Oops" });
check("conflict gets the reload hint", actionOutcome({ serverError: "CONFLICT: Changed elsewhere." }, "ok"), { error: "Changed elsewhere. Something else changed first." });
check("confirm mismatch shows A's message, not the code", actionOutcome({ serverError: "CONFIRM_MISMATCH: Type the email exactly." }, "ok"), { error: "Type the email exactly." });
check("validation errors read", actionOutcome({ validationErrors: { reason: { _errors: ["Too short"] } } }, "ok"), { error: "Too short" });
check("no answer", "error" in actionOutcome(undefined, "ok"), true);
check("ok with auditId", actionOutcome({ data: { changed: true, auditId: "a1" } }, "Done."), { ok: "Done.", auditId: "a1", data: { changed: true, auditId: "a1" } });
check("unchanged says so", (actionOutcome({ data: { changed: false, auditId: null } }, "Done.") as { ok: string }).ok, "Nothing to change: it was already this way.");
check("ok text from data", (actionOutcome({ data: { revoked: 3 } }, (d) => `${d.revoked} ended`) as { ok: string }).ok, "3 ended");

// --- Routes, tabs, sections, palette ---------------------------------------
check("account route default tab has no query", adminRoutes.account("u1"), "/dashboard/admin/accounts/u1");
check("account route tab", adminRoutes.account("u1", "security"), "/dashboard/admin/accounts/u1?tab=security");
check("pickTab falls back to the first", [pickTab(ACCOUNT_TABS, "money"), pickTab(ACCOUNT_TABS, "nope"), pickTab(ACCOUNT_TABS, undefined)], ["money", "profile", "profile"]);
check("audit route with filters", adminRoutes.audit({ targetId: "u1", action: undefined }), "/dashboard/admin/audit?targetId=u1");
check("sections in order", ADMIN_SECTIONS.map((s) => s.label), ["Accounts", "Workspaces", "Money", "Operations", "Trust and safety", "Privacy", "Audit", "Admin team"]);
check("section of a record page", adminSectionFor("/dashboard/admin/accounts/u1")?.key, "accounts");
check("section of a billing page", adminSectionFor("/dashboard/admin/billing/recoveries")?.key, "money");
check("no section outside the console", adminSectionFor("/dashboard/students"), null);
check("palette: nothing for non-admins", adminPaletteLinks(["/dashboard", "/dashboard/students"]), []);
const extra = adminPaletteLinks(["/dashboard/admin/accounts", "/dashboard/admin/billing"]).map((l) => l.href);
check("palette: search and views the sidebar lacks", [extra[0], extra.includes("/dashboard/admin/billing/recoveries"), extra.includes("/dashboard/admin/accounts")], ["/dashboard/admin/search", true, false]);
check("palette: no duplicates", new Set(extra).size, extra.length);

// --- Accounts and workspaces filters ---------------------------------------
const af = readFilters({ q: "thandi", kind: "parent", twoFactor: "no", neverSignedIn: "yes", sort: "name", cursor: "c9" }, ACCOUNT_FILTERS);
const ai = accountQueryInput(af);
check("accounts input", [ai.q, ai.kind, ai.twoFactor, ai.neverSignedIn, ai.emailVerified, ai.sort, ai.cursor, ai.limit], ["thandi", "parent", false, true, undefined, "name", "c9", 50]);
check("accounts export drops the cursor and sends booleans", exportHref("users", af), "/api/admin/export/users?kind=parent&neverSignedIn=true&q=thandi&sort=name&twoFactor=false");
check("export with no filters", exportHref("audit", {}), "/api/admin/export/audit");
const wi = workspaceQueryInput(readFilters({ state: "PAST_DUE", suspended: "yes", tier: "GOLD" }, WORKSPACE_FILTERS));
check("workspaces input", [wi.state, wi.suspended, wi.tier], ["PAST_DUE", true, undefined]);

// --- Home ------------------------------------------------------------------
const zero: PlatformKpis = {
  accountsByKind: {}, newAccounts7d: 0, workspacesByState: {}, suspendedWorkspaces: 0, mrrCents: 0, collected30dCents: 0,
  failedPayments7d: { count: 0, cents: 0 }, overdueCents: 0, openSupportQueries: 0, newEnquiries7d: 0,
  emailFailures24h: 0, jobFailures24h: 0, webhookFailures24h: 0, providerEventFailures24h: 0,
};
check("attention: nothing on a quiet day", attentionItems(zero), []);
check(
  "attention: payments first, singular wording",
  attentionItems({ ...zero, failedPayments7d: { count: 1, cents: 100 }, openSupportQueries: 2, workspacesByState: { PAST_DUE: 1 } }).map((a) => a.label),
  ["1 payment failed in the last 7 days", "1 workspace is past due", "2 support queries are open"],
);

// --- Impersonation timer ---------------------------------------------------
const t0 = Date.parse("2026-12-05T10:00:00Z");
check("minutes left rounds up", minutesLeft("2026-12-05T10:29:01Z", t0), 30);
check("minutes left never negative", [minutesLeft("2026-12-05T09:00:00Z", t0), minutesLeft("not a date", t0)], [0, 0]);

// --- Money screens ---------------------------------------------------------
check("section of a money page", adminSectionFor("/dashboard/admin/money/payments/abc")?.key, "money");
check("every money view is in the Money ribbon", [adminRoutes.money, adminRoutes.platformInvoices, adminRoutes.dunning, adminRoutes.fees, adminRoutes.payments, adminRoutes.refunds, adminRoutes.payouts, adminRoutes.redemptions, adminRoutes.tiers, adminRoutes.reconcile, adminRoutes.events].every((h) => ADMIN_SECTIONS.find((s) => s.key === "money")!.links.some((l) => l.href === h)), true);
check(
  "money export: no cursor, yes/no as booleans, renamed keys",
  moneyExportHref("reconciliation", { cursor: "abc", all: "yes", from: "2026-11-01", purpose: undefined }, { all: "onlyMismatches" }),
  "/api/admin/export/reconciliation?from=2026-11-01&onlyMismatches=true",
);
check("money export with no filters", moneyExportHref("payments", {}), "/api/admin/export/payments");
check("invoice filters reject an unknown status", readFilters({ status: "BOGUS", overdue: "yes" }, PLATFORM_INVOICE_FILTERS).status, undefined);
check("dunning stage filter leaves out NONE", readFilters({ stage: "NONE" }, DUNNING_FILTERS).stage, undefined);
check("end of day", [endOfDay("2026-12-05"), endOfDay(undefined)], ["2026-12-05T23:59:59.999Z", undefined]);
check("yes/no", [yesNo("yes"), yesNo("no"), yesNo(undefined)], [true, false, undefined]);
check("days past due", [daysPastDue("2026-12-01T10:00:00Z", Date.parse("2026-12-05T10:00:00Z")), daysPastDue("2026-12-09T10:00:00Z", Date.parse("2026-12-05T10:00:00Z"))], [4, -4]);
check("unknown status falls back to words", statusOf(RECONCILE_PROBLEM, "NEW_KIND"), { label: "new kind", tone: "neutral" });
check("home failed payments link opens the failed list", attentionItems({ ...zero, failedPayments7d: { count: 2, cents: 1 } })[0].href, `${adminRoutes.payments}?status=FAILED`);

check("SA bucket is UTC+2", [saBucket(new Date("2026-11-30T22:30:00Z"), "day"), saBucket(new Date("2026-11-30T22:30:00Z"), "month")], ["2026-12-01", "2026-12"]);
check(
  "fill buckets: zeros between, across a year end",
  fillBuckets([{ bucket: "2026-11", n: 5 }], new Date("2026-10-15T00:00:00Z"), new Date("2027-01-10T00:00:00Z"), "month", (bucket) => ({ bucket, n: 0 })).map((b) => `${b.bucket}:${b.n}`),
  ["2026-10:0", "2026-11:5", "2026-12:0", "2027-01:0"],
);
check("fill buckets: days", fillBuckets([], new Date("2026-12-01T10:00:00Z"), new Date("2026-12-03T10:00:00Z"), "day", (bucket) => ({ bucket })).length, 3);

// --- Money dialogs and operations ------------------------------------------
check("rand to cents", [randToCents("1250"), randToCents("1 250,50"), randToCents("R99.9"), randToCents("12.345"), randToCents(""), randToCents("abc")], [125000, 125050, 9990, null, null, null]);
check("until is the next midnight", [untilExclusive("2026-12-05"), untilExclusive(undefined)], ["2026-12-06T00:00:00.000Z", undefined]);
check("schedule in words", [scheduleWords("*/5 * * * *"), scheduleWords("0 * * * *"), scheduleWords("30 0 * * *"), scheduleWords("0 9 * * 1")], ["every 5 minutes", "hourly at :00", "daily at 00:30 UTC", "0 9 * * 1"]);
check("wait in words", [waitWords(45), waitWords(200), waitWords(18603)], ["45 minutes", "3 hours", "13 days"]);
check("section of an ops page", adminSectionFor("/dashboard/admin/ops/emails")?.key, "ops");
check("every ops failure on the home page links somewhere", attentionItems({ ...zero, jobFailures24h: 1, emailFailures24h: 1, webhookFailures24h: 1, providerEventFailures24h: 1 }).every((a) => a.href !== null), true);

// --- Staff roles and approvals (batch 2) ----------------------------------
check("perms from permission strings", adminPermsOf(["admin.console", "admin.money", "admin.refund"]), { accounts: false, security: false, impersonate: false, money: true, refund: true, pricing: false, ops: false, delete: false, merge: false, staff: false, approve: false, override: false });
check("no staff role reads as Super admin", [staffRoleLabel(null), staffRoleLabel("FINANCE")], ["Super admin", "Finance"]);
const pendingRun = { pending: true, approvalId: "ap1", expiresAt: "2026-12-06T10:00:00.000Z", preview: {}, auditId: "au1" };
check("a pending gated action is spotted", pendingApproval(pendingRun)?.approvalId, "ap1");
check("a normal result isn't pending", pendingApproval({ changed: true, auditId: "a" }), null);
const pendingOutcome = actionOutcome({ data: pendingRun }, "Deleted.");
check("pending outcome says it waits for a second admin", "ok" in pendingOutcome && isPendingText(pendingOutcome.ok), true);
check("home lists waiting approvals", attentionItems({ ...zero }, { pendingApprovals: 2 }).map((a) => a.href), [adminRoutes.approvals]);
check("home skips approvals when none wait", attentionItems({ ...zero }, { pendingApprovals: 0 }).length, 0);
check("team section holds approvals and staff", [adminSectionFor("/dashboard/admin/approvals")?.key, adminSectionFor("/dashboard/admin/staff")?.key], ["team", "team"]);
check("approval filters", readFilters({ status: "ALL", mine: "yes" }, APPROVAL_FILTERS), { status: "ALL", mine: "yes", cursor: undefined });
check("approval action in words", [approvalActionLabel("adminDeleteNow"), approvalActionLabel("somethingNew")], ["Delete an account now", "somethingNew"]);
check("preview values as text", [previewValue(null), previewValue(""), previewValue(5), previewValue(false), previewValue({ a: 1 })], [null, null, "5", "false", '{"a":1}']);
check(
  "stored preview keeps the typed confirmation",
  toActionPreview({ changes: [{ label: "Owner", before: "Ann", after: null }], undoable: false, confirmText: "ws-1", warnings: [] }),
  { changes: [{ label: "Owner", before: "Ann", after: null }], undoable: false, undoHint: undefined, confirmText: "ws-1", warnings: [] },
);

// --- The books (batch 3) ---------------------------------------------------
check("bps as a percentage", [bpsPercent(10250), bpsPercent(1500), bpsPercent(0), bpsPercent(null)], [`${(102.5).toLocaleString("en-ZA")}%`, "15%", "0%", "—"]);
check("typed percentage to bps", [percentToBps("15"), percentToBps("15,5%"), percentToBps("51"), percentToBps("abc")], [1500, 1550, null, null]);
check("VAT number is 10 digits starting with 4", [isVatNumber("4123456789"), isVatNumber("5123456789"), isVatNumber("412345678")], [true, false, false]);
check("day before, across a month", [dayBefore("2026-12-01"), dayBefore("2027-01-01")], ["2026-11-30", "2026-12-31"]);
check("months between, across a year end", monthsBetween("2026-11", "2027-02"), ["2026-11", "2026-12", "2027-01", "2027-02"]);
check("months between, reversed", monthsBetween("2026-12", "2026-11"), []);
check(
  "close blocker: in progress, drafts, fine",
  [closeBlocker({ month: "2026-12", drafts: 0 }, "2026-12"), closeBlocker({ month: "2026-11", drafts: 2 }, "2026-12"), closeBlocker({ month: "2026-11", drafts: 0 }, "2026-12")],
  ["The month hasn't ended yet.", "2 draft invoices still open; issue or delete them first.", null],
);
check("settlement filters default to nothing", readFilters({ status: "OPEN", kind: "BOGUS" }, SETTLEMENT_FILTERS), { status: "OPEN", kind: undefined, from: undefined, to: undefined, cursor: undefined });
check("a closed month's error says what to do", splitServerError("PERIOD_CLOSED: ").message, "That month's books are closed. Issue a credit note instead.");
check("books pages sit in Money", ["settlement", "aging", "periods", "tax"].map((k) => adminSectionFor(`/dashboard/admin/money/${k}`)?.key), ["money", "money", "money", "money"]);
check(
  "settlement CSV drops the cursor and an any-status choice",
  moneyExportHref("reconciliation-items", { cursor: "c", status: undefined, kind: "FEE_MISMATCH", from: "2026-11-01" }),
  "/api/admin/export/reconciliation-items?from=2026-11-01&kind=FEE_MISMATCH",
);

// --- Console invoices, codes and caps -------------------------------------
check("no lines is an error", readLines([emptyLine()]), { error: "Add at least one line." });
check(
  "lines read, blank rows skipped, kind kept",
  readLines([{ description: " Set-up ", quantity: "2", unitRand: "R250", kind: "ADDON" }, emptyLine()]),
  { lines: [{ description: "Set-up", quantity: 2, unitPriceCents: 25000, kind: "ADDON" }] },
);
check("a line without a price says which", readLines([{ description: "a", quantity: "1", unitRand: "x", kind: "ADDON" }]), { error: "Line 1's price must be an amount in rand, like 250 or 250.00." });
check("a zero quantity is refused", "error" in readLines([{ description: "a", quantity: "0", unitRand: "1", kind: "ADDON" }]), true);
check("lines total", linesTotal([{ description: "a", quantity: 2, unitPriceCents: 250 }, { description: "b", quantity: 1, unitPriceCents: 100 }]), 600);
check(
  "invoice actions by status",
  ["DRAFT", "OPEN", "PAID", "VOID"].map((s) => invoiceActionsFor(s)),
  [{ issue: true, send: false, reissue: true }, { issue: false, send: true, reissue: true }, { issue: false, send: true, reissue: false }, { issue: false, send: false, reissue: false }],
);
check("cap: empty is no cap, words refused", [readCap(""), readCap("1 000"), readCap("abc"), readCap("20000000")], [{ value: null }, { value: 1000 }, { error: "Enter a whole number, or leave it empty for no cap." }, { error: "At most 10 000 000." }]);
check("limit: zero refused, empty is none", [readLimit(""), readLimit("5"), "error" in readLimit("0")], [{ value: null }, { value: 5 }, true]);
check("meter in words", [meterLabel("AI_MARKS"), meterLabel("NEW_METER")], ["AI marking", "NEW_METER"]);

// --- Invoice page, caps, flags and AI (batch 4) ----------------------------
check(
  "only console lines are editable drafts",
  linesToDrafts([{ kind: "ADDON", description: "Help", quantity: 2, unitPriceCents: 12345 }, { kind: "VAT", description: "VAT 15%", quantity: 1, unitPriceCents: 100 }]),
  [{ description: "Help", quantity: "2", unitRand: "123.45", kind: "ADDON" }],
);
check(
  "edit blocker: renewal, closed month, paid, fine",
  [
    editBlocker({ consoleMade: false, status: "OPEN", periodClosed: false, paidCents: 0 }) !== null,
    editBlocker({ consoleMade: true, status: "OPEN", periodClosed: true, paidCents: 0 }),
    editBlocker({ consoleMade: true, status: "OPEN", periodClosed: false, paidCents: 100 }),
    editBlocker({ consoleMade: true, status: "DRAFT", periodClosed: false, paidCents: 0 }),
  ],
  [true, "Its month is closed; issue a credit note instead.", "It has a payment; refund or void that first.", null],
);
check("AI spend cap is typed in rand", [readMeterCap("AI_SPEND_CENTS", "500"), readMeterCap("AI_SPEND_CENTS", ""), readMeterCap("AI_MARKS", "500")], [{ value: 50000 }, { value: null }, { value: 500 }]);
check("cap in words", [capWords("AI_SPEND_CENTS", 50000).startsWith("R500"), capWords("AI_MARKS", 1200), capWords("AI_MARKS", null)], [true, `${(1200).toLocaleString("en-ZA")} marks`, "No cap"]);
check(
  "flag state",
  [flagState({ killed: true, rolloutBps: 10000, exists: true }).label, flagState({ killed: false, rolloutBps: 2500, exists: true }).label, flagState({ killed: false, rolloutBps: 0, exists: false }).label],
  ["Off everywhere", "On for 25% of workspaces", "On everywhere"],
);
check("rollout to bps", [rolloutToBps("25"), rolloutToBps("12,5%"), rolloutToBps("101"), rolloutToBps("x")], [2500, 1250, null, null]);
check("dollars from micro-USD", [usd(1_234_567), usd(5_000), usd(0)], ["$1.23", "<$0.01", "$0.00"]);
check("AI feature in words", [aiFeatureLabel("ai-assist:lesson_plan"), aiFeatureLabel("ai-marking"), aiFeatureLabel("other")], ["AI help: lesson plan", "AI marking", "other"]);
check("compact counts", [compactCount(950), compactCount(12_400), compactCount(2_340_000)], [(950).toLocaleString("en-ZA"), "12k", "2.3M"]);
check("home flags AI caps reached", attentionItems({ ...zero, aiCapsReached: 2 }).map((a) => a.href), [adminRoutes.aiUsage]);
check("ops pages for flags and AI sit in Operations", [adminSectionFor("/dashboard/admin/ops/flags/ai-marking")?.key, adminSectionFor("/dashboard/admin/ops/ai")?.key], ["ops", "ops"]);
check("an invoice page sits in Money", adminSectionFor(adminRoutes.invoice("x"))?.key, "money");


// Batch 5: trust and safety (admin.md 8.10a).
check("cidr: plain v4 ok", cidrProblem("203.0.113.7"), null);
check("cidr: v4 range ok", cidrProblem(" 203.0.113.0/24 "), null);
check("cidr: v6 ok", cidrProblem("2001:db8::/48"), null);
check("cidr: /0 refused", cidrProblem("0.0.0.0/0"), "A /0 range would block everyone.");
check("cidr: too wide", cidrProblem("10.0.0.0/4"), "That range is too wide; block at most a /8.");
check("cidr: bad octet", cidrProblem("300.1.1.1") !== null, true);
check("cidr: empty", cidrProblem("  "), "Give an address or a range.");
check("cidr: /33", cidrProblem("1.2.3.4/33"), "The range size can be at most 32.");
check("audience: everyone", audienceWords({ personas: [], workspaceIds: [], branchIds: [], tierKeys: [] }), "Everyone");
check("audience: mixed", audienceWords({ personas: ["learner", "guardian"], workspaceIds: ["a", "b"], branchIds: [], tierKeys: ["PLUS", "PRO"] }), "Students and Parents · 2 workspaces · Plus and Pro plans");
check("audience: three personas", audienceWords({ personas: ["learner", "guardian", "staff"], workspaceIds: [], branchIds: ["x"], tierKeys: ["CORE"] }), "Students, Parents and Workspace staff · 1 branch · Core plan");
check("readIds splits and dedupes", readIds(" a1, b2  a1 ;c3 "), ["a1", "b2", "c3"]);
check("badIds", badIds(["ok_1", "no way", "x"]), ["no way"]);
check("sastToIso", sastToIso("2026-12-05T08:00"), "2026-12-05T06:00:00.000Z");
check("sastToIso rejects junk", sastToIso("tomorrow"), null);
check("isoToSast round trip", isoToSast(sastToIso("2026-12-31T23:30")!), "2026-12-31T23:30");
check("agentWords chrome on windows", agentWords("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"), "Chrome on Windows");
check("agentWords edge", agentWords("Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36 Edg/120.0"), "Edge on Windows");
check("agentWords empty", agentWords(null), "—");
check("concern unknown", concernOf("none").label, "Flagged");
check("concern safety", concernOf("safety").tone, "danger");
check("sign-in filters drop bad kind", readFilters({ kind: "NOPE", hours: "168" }, SIGNIN_FILTERS).kind, undefined);
check("safety section for chat page", adminSectionFor("/dashboard/admin/safety/chats")?.key, "safety");
check("safety routes", [adminRoutes.safety, adminRoutes.blockedIps, adminRoutes.flaggedChats, adminRoutes.announcements], ["/dashboard/admin/safety", "/dashboard/admin/safety/blocked", "/dashboard/admin/safety/chats", "/dashboard/admin/safety/announcements"]);


// Batch 6: privacy and support (admin.md 8.12 to 8.15).
check("days left: late", daysLeftWords(-3), { text: "3 days late", tone: "danger" });
check("days left: one late", daysLeftWords(-1).text, "1 day late");
check("days left: today", daysLeftWords(0).text, "Due today");
check("days left: soon", daysLeftWords(5), { text: "5 days left", tone: "warning" });
check("days left: plenty", daysLeftWords(20).tone, "neutral");
check("steps: email request not verified", drNextSteps({ status: "RECEIVED", via: "EMAIL", verifiedAt: null }), ["verify", "assign", "refuse"]);
check("steps: verified", drNextSteps({ status: "IN_PROGRESS", via: "EMAIL", verifiedAt: "2026-12-01T00:00:00Z" }), ["run", "assign", "refuse"]);
check("steps: self-service runs", drNextSteps({ status: "IN_PROGRESS", via: "SELF", verifiedAt: null })[0], "run");
check("steps: done has none", drNextSteps({ status: "DONE", via: "SELF", verifiedAt: null }), []);
check("completion: scheduled", completionWords({ scheduledFor: "2026-12-19T00:00:00Z" }), "Deletion scheduled for 2026-12-19");
check("completion: export counts", completionWords({ counts: { grades: 3, messages: 1200 } }), `Exported ${(1203).toLocaleString("en-ZA")} records`);
check("completion: unknown", completionWords({ x: 1 }), null);
check("keep: days", keepWords(90), "90 days");
check("keep: one day", keepWords(1), "1 day");
check("keep: years", [keepWords(365), keepWords(730), keepWords(1826), keepWords(3653)], ["1 year", "2 years", "5 years", "10 years"]);
check("business: minutes", businessWords(45), "45 min");
check("business: hours", businessWords(200), "3 h 20 min");
check("business: whole hours", businessWords(120), "2 h");
check("business: days", [businessWords(1080), businessWords(1320)], ["2 days", "2 days 4 h"]);
check("business: none", businessWords(null), "—");
check("assignee filter", [readAssignee("none"), readAssignee("abc_1"), readAssignee("no way"), readAssignee(undefined)], ["none", "abc_1", undefined, undefined]);
check("home flags late data requests first", attentionItems({ ...zero, dataRequestsOverdue: 1, dataRequestsDueSoon: 2, aiCapsReached: 1 }).map((a) => a.key).slice(0, 2), ["dr-late", "dr-soon"]);
check("privacy section", adminSectionFor("/dashboard/admin/privacy/holds")?.key, "privacy");
check("support queue is in operations", adminSectionFor("/dashboard/admin/support/queue")?.key, "ops");
check("money retention keeps its route", adminRoutes.retention, "/dashboard/admin/billing/retention");

console.log(failures ? `\n${failures} FAILED` : "\nALL PASS");
process.exit(failures ? 1 : 0);
