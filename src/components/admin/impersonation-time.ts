/** Whole minutes until `endsAt`, rounded up, never negative. Pure. */
export function minutesLeft(endsAt: string, now: number): number {
  const ms = new Date(endsAt).getTime() - now;
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.ceil(ms / 60_000);
}
