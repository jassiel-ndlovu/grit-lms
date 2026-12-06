/**
 * Pure rules for the Payouts page's recent payouts (a/ux/04, section 7).
 * Checked by scripts/check-payments.ts.
 *
 * Paystack settles a subaccount's share two working days after the payment
 * (T+2, weekends skipped). We don't hear about each settlement, so the
 * date is the expected one and the status follows from it.
 */

export const SETTLE_WORKING_DAYS = 2;

/** `paidAt` plus `days` working days (Monday to Friday), at the same time of day, in UTC. */
export function addWorkingDays(paidAt: Date, days: number = SETTLE_WORKING_DAYS): Date {
  const d = new Date(paidAt.getTime());
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d;
}

export type PayoutStatus = "ON_THE_WAY" | "PAID" | "REFUNDED" | "PARTIALLY_REFUNDED";

/** ON_THE_WAY until the expected settlement day, then PAID; refunds win. */
export function payoutStatus(paymentStatus: string, paidAt: Date, now: Date): PayoutStatus {
  if (paymentStatus === "REFUNDED") return "REFUNDED";
  if (paymentStatus === "PARTIALLY_REFUNDED") return "PARTIALLY_REFUNDED";
  return addWorkingDays(paidAt) <= now ? "PAID" : "ON_THE_WAY";
}

/** How many to show (a/ux/04: "a list of recent payouts"). */
export const RECENT_PAYOUTS_LIMIT = 20;
