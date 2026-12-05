/**
 * Actions that need a second Nexa admin (contracts/admin.md 8.1), and the
 * approval queue that runs them. Each gated action has a `plan` (checks,
 * the Preview, and whether approval is needed) and a `run` (the change).
 * The server actions call `gatedAction`; `decideApproval` re-plans with the
 * stored input and runs it as the approver. Server only.
 */

import "server-only";

import type { Prisma } from "@/generated/prisma";
import { refundFeeInvoice, refundPayment } from "@/features/admin/billing-overrides";
import { accountDeletionsEnabled, anonymiseAccount, soleOwnerOf } from "@/features/users/deletion";
import { userOnHold } from "@/features/users/privacy";
import { prisma } from "@/lib/db";

import { planMergeFor } from "./account-queries";
import { audit, targetUser, TX, type Admin } from "./client";
import {
  AdminError, APPROVAL_TTL_MS, approvalDecisionProblem, assertConfirm, previewsMatch, REFUND_APPROVAL_CENTS_DEFAULT, refundAmount, refundableCents,
  refundNeedsApproval, userConfirmToken, type AdminPermission, type ApprovalStatus, type Preview,
} from "./core";
import { mergeAccounts } from "./merge";

type Plan = { preview: Preview; targetType: string; targetId: string | null; workspaceId: string | null };
type ApprovalRef = { id: string; requestedById: string } | null;
type Result = Record<string, unknown> & { auditId: string | null };

type Gated<I> = {
  permission: AdminPermission;
  plan(admin: Admin, input: I): Promise<Plan>;
  run(admin: Admin, input: I, approval: ApprovalRef): Promise<Result>;
};

export type DeleteNowInput = { userId: string; reason: string; confirm: string };
export type TransferInput = { workspaceId: string; toUserId: string; demoteFormerTo?: "ADMIN" | "TUTOR"; reason: string; confirm: string };
export type MergeInput = { keepUserId: string; mergeUserId: string; reason: string; confirm: string };
export type RefundPaymentInput = { paymentId: string; amountCents?: number; reason: string; confirm?: string };
export type RefundFeeInput = { invoiceId: string; amountCents?: number; reason: string; confirm?: string };

const approvalExtra = (a: ApprovalRef) => (a ? { approvalId: a.id, requestedBy: a.requestedById } : {});

export async function refundApprovalCents(): Promise<number> {
  const s = await prisma.adminSettings.findUnique({ where: { id: "singleton" }, select: { refundApprovalCents: true } });
  return s?.refundApprovalCents ?? REFUND_APPROVAL_CENTS_DEFAULT;
}

/* ------------------------------------------------------------------------- */
/* The gated actions                                                         */
/* ------------------------------------------------------------------------- */

const deleteNow: Gated<DeleteNowInput> = {
  permission: "admin.delete",
  async plan(admin, p) {
    if (!accountDeletionsEnabled()) throw new AdminError("DISABLED", "Account deletions are switched off on this deployment (ACCOUNT_DELETIONS)");
    const u = await targetUser(prisma, admin, p.userId, "delete");
    const token = userConfirmToken(u);
    assertConfirm(p.confirm, token);
    if (u.deletedAt) throw new AdminError("CONFLICT", "This account was already deleted");
    if (await userOnHold(u.id)) throw new AdminError("LEGAL_HOLD", "This account is under a legal hold");
    const sole = await soleOwnerOf(u.id);
    if (sole.length) throw new AdminError("CONFLICT", `Move ownership of ${sole.join(", ")} first`);
    return {
      targetType: "User", targetId: u.id, workspaceId: null,
      preview: {
        changes: [
          { label: "Name", before: u.name, after: "Former user" },
          { label: "Email", before: u.email, after: "removed" },
          { label: "Sign-in", before: "possible", after: "impossible" },
        ],
        undoable: false,
        undoHint: "There is no restore after deletion. Invoices, payments and audit rows stay, under the name Former user.",
        confirmText: token,
        warnings: ["This deletes the account now, without the usual 14 days to change their mind."],
        needsApproval: true,
      },
    };
  },
  async run(admin, p, approval) {
    // The audit row goes first, so the record survives even if anonymising fails part-way.
    const auditId = await prisma.$transaction((tx) => audit(tx, admin, { action: "admin.user.delete_now", targetType: "User", targetId: p.userId, reason: p.reason, extra: approvalExtra(approval) }));
    const now = new Date();
    await anonymiseAccount(p.userId, now);
    return { deletedAt: now.toISOString(), auditId };
  },
};

const transferOwnership: Gated<TransferInput> = {
  permission: "admin.merge",
  async plan(_admin, p) {
    const w = await prisma.workspace.findUnique({ where: { id: p.workspaceId }, select: { slug: true, name: true } });
    if (!w) throw new AdminError("NOT_FOUND", "No such workspace");
    assertConfirm(p.confirm, w.slug);
    const to = await prisma.user.findUnique({ where: { id: p.toUserId }, select: { id: true, email: true, deletedAt: true, emailIsPlaceholder: true } });
    if (!to || to.deletedAt) throw new AdminError("NOT_FOUND", "No such account");
    if (to.emailIsPlaceholder) throw new AdminError("CONFLICT", "An owner needs a real email address");
    const owners = await prisma.membership.findMany({ where: { workspaceId: p.workspaceId, role: "OWNER" }, select: { userId: true, user: { select: { email: true } } }, orderBy: { userId: "asc" } });
    const former = owners.filter((o) => o.userId !== to.id);
    return {
      targetType: "Workspace", targetId: p.workspaceId, workspaceId: p.workspaceId,
      preview: {
        changes: [
          { label: "Owner", before: owners.map((o) => o.user.email), after: [to.email] },
          { label: "Former owners become", before: "OWNER", after: former.length ? (p.demoteFormerTo ?? "ADMIN") : "nobody to change" },
          { label: "Billing email", before: "current", after: to.email },
        ],
        undoable: true,
        undoHint: "Transfer it back the same way.",
        confirmText: w.slug,
        warnings: [],
        needsApproval: true,
      },
    };
  },
  async run(admin, p, approval) {
    return prisma.$transaction(async (tx) => {
      const to = await tx.user.findUniqueOrThrow({ where: { id: p.toUserId }, select: { id: true, email: true } });
      const former = await tx.membership.findMany({ where: { workspaceId: p.workspaceId, role: "OWNER", userId: { not: to.id } }, select: { id: true, userId: true } });
      await tx.membership.upsert({
        where: { workspaceId_userId: { workspaceId: p.workspaceId, userId: to.id } },
        create: { workspaceId: p.workspaceId, userId: to.id, role: "OWNER", invitedById: admin.userId },
        update: { role: "OWNER", status: "ACTIVE", presetRole: null, customRoleId: null, branchIds: [] },
      });
      if (former.length) await tx.membership.updateMany({ where: { id: { in: former.map((f) => f.id) } }, data: { role: p.demoteFormerTo ?? "ADMIN" } });
      await tx.user.updateMany({ where: { id: to.id, role: { in: ["STUDENT", "PARENT"] } }, data: { role: "TUTOR", roleUnconfirmed: false } });
      await tx.subscription.updateMany({ where: { workspaceId: p.workspaceId }, data: { billingEmail: to.email } });
      const auditId = await audit(tx, admin, {
        workspaceId: p.workspaceId, action: "admin.workspace.transfer_ownership", targetType: "Workspace", targetId: p.workspaceId, reason: p.reason,
        before: { owners: former.map((f) => f.userId) }, after: { owner: to.id, formerBecame: p.demoteFormerTo ?? "ADMIN" }, extra: approvalExtra(approval),
      });
      return { ownerUserId: to.id, former: former.map((f) => f.userId), auditId };
    }, TX);
  },
};

/** The plan's stable parts are the preview (compared at approval); row counts that drift, like notifications, go in the warnings. */
const STABLE_MOVES = new Set(["Membership", "Learner", "Guardianship (as guardian)", "Guardianship (as student)", "Student profile", "Tutor profile"]);

const mergeAccountsGated: Gated<MergeInput> = {
  permission: "admin.merge",
  async plan(admin, p) {
    if (admin.userId === p.mergeUserId || admin.userId === p.keepUserId) throw new AdminError("FORBIDDEN", "You can't merge your own account");
    const plan = await planMergeFor(p.keepUserId, p.mergeUserId);
    const [keep, merge] = await Promise.all([targetUser(prisma, admin, p.keepUserId, "merge"), targetUser(prisma, admin, p.mergeUserId, "merge")]);
    const token = userConfirmToken(merge);
    assertConfirm(p.confirm, token);
    if (!plan.canMerge) throw new AdminError("CONFLICT", plan.conflicts.map((c) => c.detail).join("; "));
    return {
      targetType: "User", targetId: merge.id, workspaceId: null,
      preview: {
        changes: [
          { label: "Kept account", before: userConfirmToken(keep), after: userConfirmToken(keep) },
          { label: "Merged account", before: token, after: "closed, sign-in impossible" },
          ...plan.moves.filter((m) => STABLE_MOVES.has(m.table)).map((m) => ({ label: `${m.table} moved`, before: m.rows, after: 0 })),
        ],
        undoable: false,
        undoHint: "There is no unmerge. Rows moved stay on the kept account.",
        confirmText: token,
        warnings: [
          `Also moves: ${plan.moves.filter((m) => !STABLE_MOVES.has(m.table) && m.rows > 0).map((m) => `${m.table} ${m.rows}`).join(", ") || "nothing else"}.`,
          "The merged account's sign-in, two-factor and preferences are removed.",
        ],
        needsApproval: true,
      },
    };
  },
  async run(admin, p, approval) {
    return prisma.$transaction(async (tx) => {
      const now = new Date();
      const moved = await mergeAccounts(tx, p.keepUserId, p.mergeUserId, now);
      const auditId = await audit(tx, admin, {
        action: "admin.user.merge", targetType: "User", targetId: p.mergeUserId, reason: p.reason,
        after: { mergedInto: p.keepUserId }, extra: { moved, ...approvalExtra(approval) },
      });
      return { keepUserId: p.keepUserId, moved, auditId };
    }, { timeout: 120_000 });
  },
};

async function latestAuditId(action: string, targetId: string): Promise<string | null> {
  const row = await prisma.auditLog.findFirst({ where: { action, targetId }, orderBy: { at: "desc" }, select: { id: true } });
  return row?.id ?? null;
}

function refundPreview(amount: number, refunded: number, total: number, threshold: number, confirmText: string): Preview {
  return {
    changes: [
      { label: "Refunded", before: refunded, after: refunded + amount },
      { label: "Left to refund", before: total - refunded, after: total - refunded - amount },
    ],
    undoable: false,
    undoHint: "A refund can't be taken back once the payment provider sends it.",
    confirmText,
    warnings: amount === total - refunded ? [] : ["This is a partial refund."],
    needsApproval: refundNeedsApproval(amount, threshold),
  };
}

const refundPaymentGated: Gated<RefundPaymentInput> = {
  permission: "admin.refund",
  async plan(_admin, p) {
    const pay = await prisma.payment.findUnique({ where: { id: p.paymentId }, select: { id: true, reference: true, workspaceId: true, amountCents: true, status: true, refunds: { select: { amountCents: true, status: true } } } });
    if (!pay) throw new AdminError("NOT_FOUND", "No such payment");
    if (p.confirm !== undefined) assertConfirm(p.confirm, pay.reference);
    if (pay.status !== "SUCCEEDED" && pay.status !== "PARTIALLY_REFUNDED") throw new AdminError("CONFLICT", `It is ${pay.status}`);
    const left = refundableCents(pay.amountCents, pay.refunds);
    const amount = refundAmount(p.amountCents, left);
    return { targetType: "Payment", targetId: pay.id, workspaceId: pay.workspaceId, preview: refundPreview(amount, pay.amountCents - left, pay.amountCents, await refundApprovalCents(), pay.reference) };
  },
  async run(admin, p) {
    const r = await refundPayment({ userId: admin.userId, impersonatorUserId: null }, { paymentId: p.paymentId, amountCents: p.amountCents, reason: p.reason });
    return { ...r, auditId: await latestAuditId("billing.payment.refund", p.paymentId) };
  },
};

const refundFeeGated: Gated<RefundFeeInput> = {
  permission: "admin.refund",
  async plan(_admin, p) {
    const inv = await prisma.invoice.findUnique({
      where: { id: p.invoiceId },
      select: { id: true, number: true, workspaceId: true, allocations: { where: { payment: { status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] } } }, select: { amountCents: true, refunds: { select: { amountCents: true, status: true } } } } },
    });
    if (!inv) throw new AdminError("NOT_FOUND", "No such invoice");
    if (p.confirm !== undefined) assertConfirm(p.confirm, inv.number);
    if (inv.allocations.length !== 1) throw new AdminError("CONFLICT", "Only an invoice paid online exactly once can be refunded here");
    const a = inv.allocations[0];
    const left = refundableCents(a.amountCents, a.refunds);
    const amount = refundAmount(p.amountCents, left);
    return { targetType: "Invoice", targetId: inv.id, workspaceId: inv.workspaceId, preview: refundPreview(amount, a.amountCents - left, a.amountCents, await refundApprovalCents(), inv.number) };
  },
  async run(admin, p) {
    const r = await refundFeeInvoice({ userId: admin.userId, impersonatorUserId: null }, { invoiceId: p.invoiceId, amountCents: p.amountCents, reason: p.reason });
    return { ...r, auditId: await latestAuditId("billing.fee_invoice.refund", p.invoiceId) };
  },
};

const GATED = {
  adminDeleteNow: deleteNow,
  adminTransferOwnership: transferOwnership,
  adminMergeAccounts: mergeAccountsGated,
  adminRefundPayment: refundPaymentGated,
  adminRefundFeeInvoice: refundFeeGated,
} as const;

export type GatedName = keyof typeof GATED;
type InputOf<N extends GatedName> = (typeof GATED)[N] extends Gated<infer I> ? I : never;

/* ------------------------------------------------------------------------- */
/* Running, asking, deciding                                                 */
/* ------------------------------------------------------------------------- */

export type GatedOutcome =
  | ({ dryRun: true; preview: Preview })
  | ({ pending: true; approvalId: string; expiresAt: string; preview: Preview; auditId: string | null })
  | Result;

/**
 * Runs a gated action: with `dryRun` it only describes the change; when it
 * needs a second admin it stores an approval request; otherwise it runs.
 */
export async function gatedAction<N extends GatedName>(name: N, admin: Admin, input: InputOf<N> & { dryRun?: boolean }, now: Date = new Date()): Promise<GatedOutcome> {
  const g = GATED[name] as unknown as Gated<InputOf<N>>;
  const { dryRun, ...rest } = input;
  const stored = rest as unknown as InputOf<N>;
  const plan = await g.plan(admin, stored);
  if (dryRun) return { dryRun: true, preview: plan.preview };
  if (!plan.preview.needsApproval) return g.run(admin, stored, null);

  // One open request per admin, action and target: asking again returns it.
  const open = await prisma.adminApproval.findFirst({
    where: { action: name, targetId: plan.targetId, requestedById: admin.userId, status: "PENDING", expiresAt: { gt: now } },
    select: { id: true, expiresAt: true },
  });
  if (open) return { pending: true, approvalId: open.id, expiresAt: open.expiresAt.toISOString(), preview: plan.preview, auditId: null };
  return prisma.$transaction(async (tx) => {
    const reason = (stored as { reason: string }).reason;
    const a = await tx.adminApproval.create({
      data: {
        action: name, input: stored as unknown as Prisma.InputJsonValue, preview: plan.preview as unknown as Prisma.InputJsonValue,
        targetType: plan.targetType, targetId: plan.targetId, workspaceId: plan.workspaceId, requestedById: admin.userId, reason,
        expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS),
      },
      select: { id: true, expiresAt: true },
    });
    const auditId = await audit(tx, admin, { workspaceId: plan.workspaceId, action: "admin.approval.request", targetType: "AdminApproval", targetId: a.id, reason, extra: { approvalFor: name, targetType: plan.targetType, targetId: plan.targetId } });
    return { pending: true as const, approvalId: a.id, expiresAt: a.expiresAt.toISOString(), preview: plan.preview, auditId };
  }, TX);
}

/** Approves (and runs) or rejects a request. The decider can't be the requester and needs the action's own permission. */
export async function decideApproval(admin: Admin, input: { id: string; approve: boolean; note: string }, now: Date = new Date()) {
  const a = await prisma.adminApproval.findUnique({ where: { id: input.id } });
  if (!a) throw new AdminError("NOT_FOUND", "No such request");
  const problem = approvalDecisionProblem({ status: a.status as ApprovalStatus, expiresAt: a.expiresAt, requestedById: a.requestedById }, admin.userId, now);
  if (problem) {
    if (a.status === "PENDING" && a.expiresAt <= now) await prisma.adminApproval.updateMany({ where: { id: a.id, status: "PENDING" }, data: { status: "EXPIRED" } });
    throw new AdminError("CONFLICT", problem);
  }
  const name = a.action as GatedName;
  const g = GATED[name] as unknown as Gated<unknown> | undefined;
  if (!g) throw new AdminError("INVALID", `Unknown action ${a.action}`);
  if (!admin.permissions.includes(g.permission)) throw new AdminError("FORBIDDEN", `Deciding this needs ${g.permission}`);

  // Claim the request, so two approvers can't both run it.
  const claimed = await prisma.adminApproval.updateMany({
    where: { id: a.id, status: "PENDING" },
    data: { status: input.approve ? "APPROVED" : "REJECTED", decidedById: admin.userId, decidedAt: now, decisionNote: input.note },
  });
  if (claimed.count === 0) throw new AdminError("CONFLICT", "Someone else decided it first");
  const decisionAuditId = await prisma.$transaction((tx) => audit(tx, admin, {
    workspaceId: a.workspaceId, action: input.approve ? "admin.approval.approve" : "admin.approval.reject", targetType: "AdminApproval", targetId: a.id, reason: input.note,
    extra: { approvalFor: a.action, requestedBy: a.requestedById, targetType: a.targetType, targetId: a.targetId },
  }));
  if (!input.approve) return { status: "REJECTED" as const, auditId: decisionAuditId };

  const fail = async (message: string) => {
    await prisma.adminApproval.update({ where: { id: a.id }, data: { status: "FAILED", error: message.slice(0, 500) } });
  };
  let plan: Plan;
  try {
    plan = await g.plan(admin, a.input);
  } catch (e) {
    await fail((e as Error).message);
    throw e;
  }
  if (!previewsMatch(plan.preview, a.preview as unknown as Preview)) {
    await fail("The target changed after the request");
    throw new AdminError("CONFLICT", "The target changed after the request; ask again so the preview is current");
  }
  try {
    const result = await g.run(admin, a.input, { id: a.id, requestedById: a.requestedById });
    await prisma.adminApproval.update({ where: { id: a.id }, data: { status: "EXECUTED", executedAt: new Date(), result: result as Prisma.InputJsonValue } });
    return { status: "EXECUTED" as const, result, auditId: decisionAuditId };
  } catch (e) {
    await fail((e as Error).message);
    throw e;
  }
}

/** The requester withdraws a pending request. */
export async function cancelApproval(admin: Admin, input: { id: string; reason: string }) {
  return prisma.$transaction(async (tx) => {
    const a = await tx.adminApproval.findUnique({ where: { id: input.id }, select: { requestedById: true, status: true, workspaceId: true, action: true } });
    if (!a) throw new AdminError("NOT_FOUND", "No such request");
    if (a.requestedById !== admin.userId) throw new AdminError("FORBIDDEN", "Only the admin who asked can withdraw it");
    if (a.status !== "PENDING") return { changed: false, auditId: null };
    await tx.adminApproval.update({ where: { id: input.id }, data: { status: "CANCELLED", decidedAt: new Date() } });
    const auditId = await audit(tx, admin, { workspaceId: a.workspaceId, action: "admin.approval.cancel", targetType: "AdminApproval", targetId: input.id, reason: input.reason, extra: { approvalFor: a.action } });
    return { changed: true, auditId };
  }, TX);
}
