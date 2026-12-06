/**
 * Re-entering the password before changing where money goes (a/ux/04,
 * section 7): the same check as changing an email address
 * (features/auth/email-change.ts). Server only.
 */

import "server-only";

import { checkPassword } from "@/features/auth/email-change";
import { BillingError } from "@/features/billing/errors";
import { prisma } from "@/lib/db";

/** Throws REAUTH_REQUIRED unless `password` is the user's current password. */
export async function assertPasswordAgain(userId: string, password: string | undefined) {
  const hasPassword = !!(await prisma.account.findFirst({ where: { userId, providerId: "credential", password: { not: null } }, select: { id: true } }))
    || !!(await prisma.user.findUnique({ where: { id: userId }, select: { password: true } }))?.password;
  if (!hasPassword) throw new BillingError("REAUTH_REQUIRED", "Your account has no password yet. Set one with \"Forgot password\" on the sign-in page, then change the bank account.");
  if (!password) throw new BillingError("REAUTH_REQUIRED", "Enter your password to change the bank account.");
  if (!(await checkPassword(userId, password))) throw new BillingError("REAUTH_REQUIRED", "That password isn't right.");
}
