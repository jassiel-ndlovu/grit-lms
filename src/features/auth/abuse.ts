/**
 * Sign-in abuse, database side (docs/revamp/contracts/admin.md 8.10): auth
 * events, blocked IPs and automatic lockout. Called from the Better Auth
 * hooks in src/lib/better-auth.ts. Never throws for a logging failure:
 * signing in matters more than the log. Server only.
 */

import "server-only";

import { prisma } from "@/lib/db";

import { AUTH_EVENT_IP_DAYS, identifierHash, ipBlocked, isLocked, LOCK_FOR_MS, LOCK_WINDOW_MS, shouldLock } from "./abuse-core";

type Kind = "SIGN_IN_FAILED" | "SIGN_IN_OK" | "SIGN_UP" | "LOCKED" | "UNLOCKED" | "BLOCKED_IP";

function secret(): string {
  return process.env.BETTER_AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? "nexa-dev-secret";
}

export function hashIdentifier(identifier: string | null | undefined): string | null {
  return identifier?.trim() ? identifierHash(identifier, secret()) : null;
}

export async function recordAuthEvent(e: { kind: Kind; userId?: string | null; identifier?: string | null; ip?: string | null; userAgent?: string | null }): Promise<void> {
  await prisma.authEvent.create({
    data: { kind: e.kind, userId: e.userId ?? null, identifierHash: hashIdentifier(e.identifier), ip: e.ip?.slice(0, 64) ?? null, userAgent: e.userAgent?.slice(0, 300) ?? null },
  }).catch((err) => console.error("[auth-events]", (err as Error).message));
}

/** Live blocked ranges, cached in this server instance for a minute. */
let cache: { at: number; cidrs: string[] } | null = null;
export async function blockedCidrs(now: Date = new Date()): Promise<string[]> {
  if (cache && now.getTime() - cache.at < 60_000) return cache.cidrs;
  const rows = await prisma.blockedIp.findMany({ where: { removedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, select: { cidr: true } });
  cache = { at: now.getTime(), cidrs: rows.map((r) => r.cidr) };
  return cache.cidrs;
}

/** Drops the cache after an admin changes the list, so this instance applies it at once. */
export function forgetBlockedCidrs(): void {
  cache = null;
}

export async function isIpBlocked(ip: string | null | undefined): Promise<boolean> {
  if (!ip) return false;
  return ipBlocked(ip, await blockedCidrs());
}

/** The user an email or username names, if any. */
export async function userForIdentifier(identifier: string | null | undefined) {
  const id = identifier?.trim().toLowerCase();
  if (!id) return null;
  return prisma.user.findFirst({
    where: id.includes("@") ? { email: { equals: id, mode: "insensitive" } } : { username: id },
    select: { id: true, lockedUntil: true },
  });
}

/**
 * After a failed sign-in: log it, and lock the account once the identifier
 * has failed LOCK_THRESHOLD times in the window. Returns whether it locked.
 */
export async function onSignInFailed(input: { identifier: string | null; ip: string | null; userAgent: string | null }, now: Date = new Date()): Promise<boolean> {
  try {
    const user = await userForIdentifier(input.identifier);
    await recordAuthEvent({ kind: "SIGN_IN_FAILED", userId: user?.id ?? null, identifier: input.identifier, ip: input.ip, userAgent: input.userAgent });
    if (!user || isLocked(user.lockedUntil, now)) return false;
    const hash = hashIdentifier(input.identifier);
    const failures = await prisma.authEvent.count({ where: { kind: "SIGN_IN_FAILED", identifierHash: hash, createdAt: { gte: new Date(now.getTime() - LOCK_WINDOW_MS) } } });
    if (!shouldLock(failures)) return false;
    const locked = await prisma.user.updateMany({ where: { id: user.id, OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] }, data: { lockedUntil: new Date(now.getTime() + LOCK_FOR_MS) } });
    if (!locked.count) return false;
    await recordAuthEvent({ kind: "LOCKED", userId: user.id, identifier: input.identifier, ip: input.ip, userAgent: input.userAgent });
    return true;
  } catch (e) {
    console.error("[auth-events] sign-in failure:", (e as Error).message);
    return false;
  }
}

/** Clears raw IPs and user agents older than AUTH_EVENT_IP_DAYS (8.13). Run by the housekeeping job. */
export async function pruneAuthEventIps(now: Date = new Date()): Promise<number> {
  const r = await prisma.authEvent.updateMany({
    where: { createdAt: { lt: new Date(now.getTime() - AUTH_EVENT_IP_DAYS * 86_400_000) }, OR: [{ ip: { not: null } }, { userAgent: { not: null } }] },
    data: { ip: null, userAgent: null },
  });
  return r.count;
}
