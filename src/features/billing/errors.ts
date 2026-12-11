/**
 * Billing errors with the stable codes from docs/revamp/contracts/billing.md.
 * safe-action turns them into `serverError: "<CODE>: <message>"`; B maps the
 * code to a message. Client-safe.
 */

export type BillingErrorCode =
  | "TRIAL_CAP_REACHED"
  | "READ_ONLY"
  | "PAST_DUE"
  | "CODE_INVALID"
  | "CODE_EXPIRED"
  | "CODE_USED"
  | "CARD_REQUIRED"
  | "PROVIDER_ERROR"
  | "FORBIDDEN"
  | "BILLING_DISABLED"
  | "NOT_FOUND"
  /** First payment with no enrolled learners: nothing to charge yet. */
  | "NOTHING_TO_BILL"
  /** Changing a payout account: the password is missing or wrong (contract section 3). */
  | "REAUTH_REQUIRED";

export class BillingError extends Error {
  constructor(public readonly code: BillingErrorCode, message?: string) {
    super(message ?? code);
    this.name = "BillingError";
  }
}

/** BILLING=1 turns Phase 2 billing on. Off in production until the owner says so. */
export function isBillingEnabled(): boolean {
  return process.env.BILLING === "1";
}

/**
 * Tutors may set up their own organisation: ONBOARDING=1, or billing on
 * (owner, 11 Dec 2026: open before payments are). With billing off the
 * 14-day trial waits for billing to start (workspaces/onboarding.ts).
 */
export function isOnboardingEnabled(): boolean {
  return isBillingEnabled() || process.env.ONBOARDING === "1";
}

export function assertBillingEnabled(): void {
  if (!isBillingEnabled()) throw new BillingError("BILLING_DISABLED", "Payments aren't switched on yet.");
}
