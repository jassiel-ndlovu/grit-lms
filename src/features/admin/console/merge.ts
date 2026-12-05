/**
 * The real account merge (docs/revamp/contracts/admin.md 8.15): moves what
 * belongs to `mergeUserId` onto `keepUserId`, then closes the merged account.
 * `planMergeFor` must show no conflicts first; `gated.ts` runs this after a
 * second admin approves. Server only.
 *
 * What moves: workspace memberships, learner records, guardianships, the
 * student and tutor profiles (and so all work, marks and classes), fee
 * invoices and payments, saved cards, support queries, study chats,
 * at-risk alerts, notifications, AI usage, saved questions and referrals.
 * What stays as it was: "who did it" columns (audit rows, created-by,
 * decided-by), which record history.
 */

import "server-only";

import type { Tx } from "./client";

type Moved = Record<string, number>;

/** Moves rows; skips a row only where the keep account already has the same one. Returns counts per table. */
export async function mergeAccounts(tx: Tx, keepUserId: string, mergeUserId: string, now: Date): Promise<Moved> {
  const k = keepUserId, m = mergeUserId;
  const moved: Moved = {};
  const put = (name: string, n: number) => { if (n) moved[name] = (moved[name] ?? 0) + n; };

  // Workspaces and learners: the plan refuses a shared workspace, so no unique clash here.
  put("Membership", (await tx.membership.updateMany({ where: { userId: m }, data: { userId: k } })).count);
  put("Learner", (await tx.learner.updateMany({ where: { userId: m }, data: { userId: k } })).count);

  // Guardianships: drop a link the keep account already has, then move the rest.
  const kg = await tx.guardianship.findMany({ where: { OR: [{ guardianUserId: k }, { studentUserId: k }] }, select: { guardianUserId: true, studentUserId: true } });
  const asGuardian = new Set(kg.filter((g) => g.guardianUserId === k).map((g) => g.studentUserId));
  const asStudent = new Set(kg.filter((g) => g.studentUserId === k).map((g) => g.guardianUserId));
  await tx.guardianship.deleteMany({ where: { OR: [{ guardianUserId: m, studentUserId: { in: [...asGuardian] } }, { studentUserId: m, guardianUserId: { in: [...asStudent] } }] } });
  put("Guardianship", (await tx.guardianship.updateMany({ where: { guardianUserId: m }, data: { guardianUserId: k } })).count);
  put("Guardianship", (await tx.guardianship.updateMany({ where: { studentUserId: m }, data: { studentUserId: k } })).count);

  // Student profile: the one with work wins (the plan refuses two with work).
  const [ks, ms] = await Promise.all([
    tx.student.findUnique({ where: { userId: k }, select: { id: true, _count: { select: { Grade: true, TestSubmission: true, submissionEntries: true, lessonCompletions: true } } } }),
    tx.student.findUnique({ where: { userId: m }, select: { id: true } }),
  ]);
  if (ms) {
    const keepHasWork = ks && ks._count.Grade + ks._count.TestSubmission + ks._count.submissionEntries + ks._count.lessonCompletions > 0;
    if (ks && !keepHasWork) await tx.student.update({ where: { id: ks.id }, data: { userId: null } });
    if (!ks || !keepHasWork) {
      await tx.student.update({ where: { id: ms.id }, data: { userId: k } });
      put("Student profile", 1);
    } else {
      await tx.student.update({ where: { id: ms.id }, data: { userId: null } });
    }
  }
  // Tutor profile: the plan refuses two.
  put("Tutor profile", (await tx.tutor.updateMany({ where: { userId: m }, data: { userId: k } })).count);

  // Money.
  put("Invoice (student)", (await tx.invoice.updateMany({ where: { studentUserId: m }, data: { studentUserId: k } })).count);
  put("Invoice (payer)", (await tx.invoice.updateMany({ where: { payerUserId: m }, data: { payerUserId: k } })).count);
  put("Payment (payer)", (await tx.payment.updateMany({ where: { payerUserId: m }, data: { payerUserId: k } })).count);
  put("Redemption (payer)", (await tx.redemption.updateMany({ where: { payerUserId: m }, data: { payerUserId: k } })).count);
  const kc = await tx.providerCustomer.findMany({ where: { userId: k }, select: { provider: true, ownerType: true, workspaceId: true } });
  for (const c of await tx.providerCustomer.findMany({ where: { userId: m }, select: { id: true, provider: true, ownerType: true, workspaceId: true } })) {
    if (kc.some((x) => x.provider === c.provider && x.ownerType === c.ownerType && x.workspaceId === c.workspaceId)) continue;
    await tx.providerCustomer.update({ where: { id: c.id }, data: { userId: k } });
    put("Saved card customer", 1);
  }

  // Learning and support.
  const kBlocks = new Set((await tx.studyAssistantBlock.findMany({ where: { studentUserId: k }, select: { courseId: true } })).map((b) => b.courseId));
  await tx.studyAssistantBlock.deleteMany({ where: { studentUserId: m, courseId: { in: [...kBlocks] } } });
  put("Study assistant block", (await tx.studyAssistantBlock.updateMany({ where: { studentUserId: m }, data: { studentUserId: k } })).count);
  put("Study chat", (await tx.studyChat.updateMany({ where: { studentUserId: m }, data: { studentUserId: k } })).count);
  for (const r of await tx.riskAlert.findMany({ where: { studentUserId: m }, select: { id: true, courseId: true, openKey: true } })) {
    const openKey = r.openKey ? `${r.courseId}:${k}` : null;
    if (openKey && (await tx.riskAlert.count({ where: { openKey } }))) {
      await tx.riskAlert.update({ where: { id: r.id }, data: { studentUserId: k, openKey: null, status: "RESOLVED", closedAt: now } });
    } else {
      await tx.riskAlert.update({ where: { id: r.id }, data: { studentUserId: k, openKey } });
    }
    put("RiskAlert", 1);
  }
  put("SupportQuery", (await tx.supportQuery.updateMany({ where: { requesterUserId: m }, data: { requesterUserId: k } })).count);
  put("SupportMessage", (await tx.supportMessage.updateMany({ where: { authorUserId: m }, data: { authorUserId: k } })).count);
  put("BankQuestion", (await tx.bankQuestion.updateMany({ where: { ownerUserId: m }, data: { ownerUserId: k } })).count);
  put("JoinRequest", (await tx.joinRequest.updateMany({ where: { requesterUserId: m }, data: { requesterUserId: k } })).count);
  put("JoinRequest", (await tx.joinRequest.updateMany({ where: { studentUserId: m }, data: { studentUserId: k } })).count);
  put("Booking (booked by)", (await tx.booking.updateMany({ where: { bookedByUserId: m }, data: { bookedByUserId: k } })).count);

  // Referrals: unique per workspace, so skip where the keep account has one.
  const kCodes = new Set((await tx.referralCode.findMany({ where: { userId: k }, select: { workspaceId: true } })).map((c) => c.workspaceId));
  put("ReferralCode", (await tx.referralCode.updateMany({ where: { userId: m, workspaceId: { notIn: [...kCodes] } }, data: { userId: k } })).count);
  put("Referral (referrer)", (await tx.referral.updateMany({ where: { referrerUserId: m }, data: { referrerUserId: k } })).count);
  const kReferred = new Set((await tx.referral.findMany({ where: { referredUserId: k }, select: { workspaceId: true } })).map((r) => r.workspaceId));
  put("Referral (referred)", (await tx.referral.updateMany({ where: { referredUserId: m, workspaceId: { notIn: [...kReferred] } }, data: { referredUserId: k } })).count);

  // Personal history.
  put("Notification", (await tx.notification.updateMany({ where: { userId: m }, data: { userId: k } })).count);
  put("ActivityLog", (await tx.activityLog.updateMany({ where: { userId: m }, data: { userId: k } })).count);
  put("OutboundEmail", (await tx.outboundEmail.updateMany({ where: { userId: m }, data: { userId: k } })).count);
  put("AiAssistRun", (await tx.aiAssistRun.updateMany({ where: { userId: m }, data: { userId: k } })).count);
  put("AiCreditEntry", (await tx.aiCreditEntry.updateMany({ where: { userId: m }, data: { userId: k } })).count);
  put("AuthEvent", (await tx.authEvent.updateMany({ where: { userId: m }, data: { userId: k } })).count);
  put("DataRequest", (await tx.dataRequest.updateMany({ where: { userId: m }, data: { userId: k } })).count);

  // Close the merged account: no sign-in, nothing left that is personal.
  put("Session (ended)", (await tx.session.deleteMany({ where: { userId: m } })).count);
  await tx.account.deleteMany({ where: { userId: m } });
  await tx.twoFactor.deleteMany({ where: { userId: m } });
  await tx.calendarFeedToken.deleteMany({ where: { userId: m } });
  await tx.userPreferences.deleteMany({ where: { userId: m } });
  await tx.emailVerificationToken.deleteMany({ where: { userId: m } });
  await tx.passwordResetToken.deleteMany({ where: { userId: m } });
  await tx.emailChangeRequest.deleteMany({ where: { userId: m } });
  await tx.user.update({
    where: { id: m },
    data: {
      name: "Merged account", email: `merged+${m}@deleted.nexa-lms.invalid`, emailIsPlaceholder: true, password: "", username: null, displayUsername: null, image: null,
      emailVerified: null, emailConfirmed: false, twoFactorEnabled: false, mustChangePassword: false, initialCodeExpiresAt: null,
      deletionRequestedAt: null, deletionCancelTokenHash: null, deletedAt: now, mergedIntoUserId: k,
    },
  });
  return moved;
}
