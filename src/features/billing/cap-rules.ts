/**
 * Which usage cap applies (docs/revamp/contracts/admin.md 8.3). Pure;
 * scripts/check-admin-console.ts tests it.
 *
 * An ADMIN cap that has not lapsed overrides: it alone applies, so an admin
 * can raise or lower a workspace's limit. Otherwise the workspace's own
 * caps (TUTOR, TRIAL) apply, and the lowest hard stop blocks.
 *
 * ADMIN caps are enforced whether or not billing is on; the workspace's own
 * caps only while it is (as before batch 4), except the trial's AI limits:
 * organisations can be set up before billing is on, and AI costs Nexa money.
 */

export type CapRow = { meter: string; limitQuantity: number; hardStop: boolean; source: "TUTOR" | "TRIAL" | "ADMIN"; until?: Date | null };

export function adminCapActive(c: Pick<CapRow, "source" | "until">, now: Date): boolean {
  return c.source === "ADMIN" && (!c.until || c.until > now);
}

/** The caps that apply to a meter now: the live ADMIN cap alone, or else the workspace's own. */
export function effectiveCaps<T extends CapRow>(rows: T[], meter: string, now: Date): T[] {
  const forMeter = rows.filter((r) => r.meter === meter);
  const admin = forMeter.find((r) => adminCapActive(r, now));
  if (admin) return [admin];
  return forMeter.filter((r) => r.source !== "ADMIN");
}

/** The hard-stop cap that can refuse use now, or null. */
export function blockingCap<T extends CapRow>(rows: T[], meter: string, now: Date, billingOn: boolean): T | null {
  const hard = effectiveCaps(rows, meter, now).filter((c) => c.hardStop && (billingOn || c.source === "ADMIN" || (c.source === "TRIAL" && meter.startsWith("AI_"))));
  if (!hard.length) return null;
  return hard.reduce((a, b) => (b.limitQuantity < a.limitQuantity ? b : a));
}

/**
 * AI cost in rand cents. Assist runs are metered in micro-USD; AI marking
 * already in ZAR milli-cents (converted when it ran).
 */
export function aiSpendCents(microUsd: number, usdZarRate: number, markingMilliCents: number): number {
  return Math.round((microUsd * usdZarRate) / 10_000 + markingMilliCents / 1000);
}
