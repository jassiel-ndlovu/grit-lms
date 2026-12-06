/**
 * Gate 2 tutor-side queries (contract section 3). Server only, behind
 * BILLING=1.
 */

import "server-only";

import { assertBillingEnabled, BillingError } from "@/features/billing/errors";
import { prisma } from "@/lib/db";
import { courseScopeOf, scopedCourseWhere } from "@/lib/viewer-core";
import { requireViewer, ViewerError } from "@/lib/viewer";
import { can, needsScope, seesAllPayoutRecoveries } from "@/lib/viewer-core";

import { listPayableInvoicesFor } from "./checkout";
import { listFeeDiscountCodesFor } from "./fee-discounts";
import { getFeeInvoiceFor, listFeeInvoicesFor, listFeeSchedulesFor, listRecentPayoutsFor, payoutSettingsFor } from "./fees";
import { getProvider } from "./provider";
import { listRecoveriesFor } from "./recovery";

export async function getPayoutSettings() {
  assertBillingEnabled();
  const viewer = await requireViewer({ workspace: true });
  if (!can(viewer, "payouts.connect") && !can(viewer, "fees.manage")) throw new ViewerError("FORBIDDEN");
  return payoutSettingsFor(viewer.workspace!.id);
}

/** South African banks Paystack can pay out to. */
export async function listBanks() {
  assertBillingEnabled();
  await requireViewer({ workspace: true });
  return getProvider().listBanks();
}

/** Staff with fees.manage, and the courses a scoped tutor may see fees for (undefined: every course). */
async function feeStaff(courseId?: string) {
  assertBillingEnabled();
  const viewer = await requireViewer({ permission: "fees.manage", workspace: true });
  let courseIds: string[] | undefined;
  if (needsScope(viewer, "fees.manage")) {
    const scope = courseScopeOf(viewer, "fees.manage");
    const rows = await prisma.course.findMany({
      where: { workspaceId: viewer.workspace!.id, ...(scope ? scopedCourseWhere(scope) : { id: "-" }) },
      select: { id: true },
    });
    courseIds = rows.map((r) => r.id);
    if (courseId && !courseIds.includes(courseId)) throw new ViewerError("FORBIDDEN");
  }
  return { viewer, workspaceId: viewer.workspace!.id, courseIds };
}

/** A tutor sees invoices for the courses they teach; owners and admins see all. */
export async function listFeeInvoices(input: { courseId?: string; learnerId?: string; status?: "OPEN" | "PAID" | "VOID" | "REFUNDED" | "PARTIALLY_REFUNDED"; cursor?: string } = {}) {
  const { workspaceId, courseIds } = await feeStaff(input.courseId);
  return listFeeInvoicesFor(workspaceId, { ...input, courseIds });
}

/** One fee invoice for the side panel, scoped like listFeeInvoices. NOT_FOUND when missing or not the viewer's. */
export async function getFeeInvoice(input: { id: string }) {
  const { workspaceId, courseIds } = await feeStaff();
  const inv = await getFeeInvoiceFor(workspaceId, { id: input.id, courseIds });
  if (!inv) throw new BillingError("NOT_FOUND", "That fee wasn't found. Refresh the page and try again.");
  return inv;
}

/** Fee schedules (course defaults and per-student fees), scoped like listFeeInvoices. */
export async function listFeeSchedules(input: { courseId?: string } = {}) {
  const { workspaceId, courseIds } = await feeStaff(input.courseId);
  return listFeeSchedulesFor(workspaceId, { courseId: input.courseId, courseIds });
}

/** Invoices a guardian (their children's) or an adult student (their own) may pay. */
export async function listPayableInvoices(input: { status?: "OPEN" | "PAID" } = {}) {
  assertBillingEnabled();
  const viewer = await requireViewer();
  const childUserIds = can(viewer, "fees.pay") ? viewer.children.map((c) => c.userId) : [];
  const selfVisible = viewer.learner?.paymentVisible === true;
  if (childUserIds.length === 0 && !selfVisible) throw new ViewerError("FORBIDDEN");
  return listPayableInvoicesFor({ userId: viewer.user.id, email: viewer.user.email, childUserIds, selfVisible }, input);
}

/**
 * Refunds being recovered from the viewer's payouts: a tutor's own account
 * in PER_TUTOR mode; owners and admins see every payout account.
 */
export async function listPayoutRecoveries() {
  assertBillingEnabled();
  const viewer = await requireViewer({ workspace: true });
  if (!can(viewer, "payouts.connect") && !can(viewer, "fees.manage")) throw new ViewerError("FORBIDDEN");
  const ws = viewer.workspace!.id;
  // Whole-organisation scope sees every account's recoveries; anyone narrower, their own (#243).
  const all = seesAllPayoutRecoveries(viewer);
  const accounts = await prisma.payoutAccount.findMany({
    where: { workspaceId: ws, ...(all ? {} : { membershipId: viewer.membership?.id ?? "-" }) },
    select: { id: true },
  });
  return listRecoveriesFor(accounts.map((a) => a.id));
}

/**
 * The last payouts to the viewer's payout account(s), for the Payouts page:
 * a tutor's own account in PER_TUTOR mode; owners and admins see every
 * account, like listPayoutRecoveries.
 */
export async function listRecentPayouts() {
  assertBillingEnabled();
  const viewer = await requireViewer({ workspace: true });
  if (!can(viewer, "payouts.connect") && !can(viewer, "fees.manage")) throw new ViewerError("FORBIDDEN");
  const all = seesAllPayoutRecoveries(viewer);
  const accounts = await prisma.payoutAccount.findMany({
    where: { workspaceId: viewer.workspace!.id, ...(all ? {} : { membershipId: viewer.membership?.id ?? "-" }) },
    select: { id: true },
  });
  return { items: await listRecentPayoutsFor(accounts.map((a) => a.id)) };
}

/** The workspace's discount codes for parent invoices. Owners and admins. */
export async function listFeeDiscountCodes() {
  assertBillingEnabled();
  const viewer = await requireViewer({ permission: "fees.manage", workspace: true });
  if (needsScope(viewer, "fees.manage")) throw new ViewerError("FORBIDDEN");
  return listFeeDiscountCodesFor(viewer.workspace!.id);
}
