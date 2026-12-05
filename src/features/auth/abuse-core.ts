/**
 * Sign-in abuse rules, pure (docs/revamp/contracts/admin.md 8.10).
 * scripts/check-admin-console.ts tests them.
 */

import { createHmac } from "node:crypto";

import { ipAllowed, parseIp } from "@/features/admin/console/core";

/** Failed sign-ins for one identifier within the window that lock the account. */
export const LOCK_THRESHOLD = 10;
export const LOCK_WINDOW_MS = 15 * 60 * 1000;
export const LOCK_FOR_MS = 30 * 60 * 1000;
/** Raw IPs on auth events are cleared after this (8.13). */
export const AUTH_EVENT_IP_DAYS = 30;

export const TOO_MANY = "Too many attempts. Try again later.";

/** A keyed hash of what was typed (email or username), lower-cased, so the table never holds it. */
export function identifierHash(identifier: string, secret: string): string {
  return createHmac("sha256", secret).update(identifier.trim().toLowerCase()).digest("hex");
}

/** Whether a failure brings the count in the window to the threshold. */
export function shouldLock(failuresInWindow: number): boolean {
  return failuresInWindow >= LOCK_THRESHOLD;
}

export function isLocked(lockedUntil: Date | null | undefined, now: Date = new Date()): boolean {
  return !!lockedUntil && lockedUntil > now;
}

/** True when the address falls in any of the ranges. An unknown address is never blocked. */
export function ipBlocked(ip: string | null | undefined, cidrs: string[]): boolean {
  if (!ip || cidrs.length === 0) return false;
  return ipAllowed(ip, cidrs.join(","));
}

/** A valid address or CIDR range, normalised; null when it isn't one. A /0 is refused: it would block everyone. */
export function normaliseCidr(raw: string): string | null {
  const s = raw.trim();
  const [addr, bitsRaw] = s.split("/");
  const ip = parseIp(addr);
  if (!ip) return null;
  if (bitsRaw === undefined) return addr;
  if (!/^\d{1,3}$/.test(bitsRaw)) return null;
  const bits = Number(bitsRaw);
  if (bits < 1 || bits > ip.bits) return null;
  return `${addr}/${bits}`;
}

/** The first x-forwarded-for hop (Vercel sets it), else x-real-ip. */
export function ipFromHeaders(h: Headers | null | undefined): string | null {
  if (!h) return null;
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip")?.trim() || null;
}
