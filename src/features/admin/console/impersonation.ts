/**
 * Impersonation (docs/revamp/contracts/admin.md 3.6). A Nexa admin views as
 * someone in a separate, short session marked with the admin's id; the
 * admin's own session cookie is kept aside and put back on stop. Every
 * server action in that session writes an audit row (src/lib/safe-action.ts).
 * Server only.
 */

import "server-only";

import { randomBytes } from "node:crypto";

import { cookies, headers } from "next/headers";

import { auth } from "@/lib/auth";
import { betterAuthInstance } from "@/lib/better-auth";
import { prisma } from "@/lib/db";

import { AdminError, IMPERSONATION_MAX_MINUTES, IMPERSONATION_MIN_MINUTES, inputKeys, signCookieValue, unsignCookieValue } from "./core";

/** Holds the admin's own signed session cookie while they view as someone. */
const RETURN_COOKIE = "nexa_imp_return";

async function authCookies() {
  const ctx = await betterAuthInstance.$context;
  const norm = (a: { secure?: boolean; sameSite?: string; path?: string; domain?: string; httpOnly?: boolean }) => ({
    httpOnly: a.httpOnly ?? true, secure: a.secure ?? false, path: a.path ?? "/", ...(a.domain ? { domain: a.domain } : {}),
    sameSite: (a.sameSite ?? "lax").toLowerCase() as "lax" | "strict" | "none",
  });
  return {
    secret: ctx.secret,
    session: { name: ctx.authCookies.sessionToken.name, attrs: norm(ctx.authCookies.sessionToken.attributes) },
    dontRemember: { name: ctx.authCookies.dontRememberToken.name, attrs: norm(ctx.authCookies.dontRememberToken.attributes) },
  };
}

/** The raw (not URI-encoded) signed value; Next encodes cookie values itself. */
const signedRaw = (value: string, secret: string) => decodeURIComponent(signCookieValue(value, secret));

/** Starts viewing as `userId`. The caller has checked admin.impersonate and the target. */
export async function startImpersonationFor(admin: { userId: string }, target: { id: string }, input: { minutes: number; reason: string }, now: Date = new Date()) {
  const minutes = Math.round(input.minutes);
  if (minutes < IMPERSONATION_MIN_MINUTES || minutes > IMPERSONATION_MAX_MINUTES) {
    throw new AdminError("INVALID", `Between ${IMPERSONATION_MIN_MINUTES} and ${IMPERSONATION_MAX_MINUTES} minutes`);
  }
  const c = await authCookies();
  const jar = await cookies();
  const own = jar.get(c.session.name)?.value;
  if (!own || !unsignCookieValue(encodeURIComponent(own), c.secret)) throw new AdminError("CONFLICT", "Sign in again first");
  if (jar.get(RETURN_COOKIE)) throw new AdminError("CONFLICT", "Stop the current impersonation first");
  const h = await headers();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + minutes * 60 * 1000);
  const session = await prisma.$transaction(async (tx) => {
    const s = await tx.session.create({
      data: {
        token, userId: target.id, expiresAt, impersonatedBy: admin.userId,
        ipAddress: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: h.get("user-agent")?.slice(0, 500) ?? null,
      },
      select: { id: true },
    });
    const a = await tx.auditLog.create({
      data: {
        workspaceId: null, actorUserId: admin.userId, impersonatorUserId: null, action: "admin.impersonation.start", targetType: "User", targetId: target.id,
        data: { reason: input.reason, minutes, sessionId: s.id, endsAt: expiresAt.toISOString() },
      },
      select: { id: true },
    });
    return { id: s.id, auditId: a.id };
  });
  // The admin's own cookie, kept for stop (a little longer than the impersonation, so stop works after it ends).
  jar.set(RETURN_COOKIE, own, { ...c.session.attrs, maxAge: (minutes + 12 * 60) * 60 });
  jar.set(c.session.name, signedRaw(token, c.secret), { ...c.session.attrs, maxAge: minutes * 60 });
  // "Don't remember" stops Better Auth extending the session past its end.
  jar.set(c.dontRemember.name, signedRaw("true", c.secret), { ...c.dontRemember.attrs, maxAge: minutes * 60 });
  return { endsAt: expiresAt.toISOString(), sessionId: session.id, auditId: session.auditId };
}

/**
 * Ends the impersonation and signs the admin back in from the kept cookie.
 * Works after the impersonation session has expired too. Returns the user
 * that was viewed, or null when there was nothing to stop.
 */
export async function stopImpersonationNow(now: Date = new Date()): Promise<{ viewedUserId: string | null; restored: boolean }> {
  const c = await authCookies();
  const jar = await cookies();
  const current = jar.get(c.session.name)?.value;
  const currentToken = current ? unsignCookieValue(encodeURIComponent(current), c.secret) : null;
  const imp = currentToken
    ? await prisma.session.findUnique({ where: { token: currentToken }, select: { id: true, userId: true, impersonatedBy: true } })
    : null;
  const back = jar.get(RETURN_COOKIE)?.value;
  const backToken = back ? unsignCookieValue(encodeURIComponent(back), c.secret) : null;
  const adminSession = backToken
    ? await prisma.session.findUnique({ where: { token: backToken }, select: { userId: true, expiresAt: true, impersonatedBy: true, user: { select: { platformRole: true } } } })
    : null;
  const adminOk = !!adminSession && adminSession.expiresAt > now && !adminSession.impersonatedBy && adminSession.user.platformRole === "NEXA_ADMIN"
    && (!imp?.impersonatedBy || imp.impersonatedBy === adminSession.userId);

  let viewedUserId: string | null = null;
  if (imp?.impersonatedBy) {
    viewedUserId = imp.userId;
    await prisma.$transaction([
      prisma.session.deleteMany({ where: { id: imp.id } }),
      prisma.auditLog.create({ data: { workspaceId: null, actorUserId: imp.impersonatedBy, action: "admin.impersonation.stop", targetType: "User", targetId: imp.userId, data: { sessionId: imp.id } } }),
    ]);
  }
  jar.delete(RETURN_COOKIE);
  jar.delete(c.dontRemember.name);
  if (adminOk) {
    jar.set(c.session.name, back!, { ...c.session.attrs, maxAge: Math.max(60, Math.floor((adminSession!.expiresAt.getTime() - now.getTime()) / 1000)) });
  } else if (imp?.impersonatedBy) {
    jar.delete(c.session.name);
  }
  return { viewedUserId, restored: adminOk };
}

/**
 * For src/lib/safe-action.ts: one audit row per server action run while a
 * Nexa admin views as someone (field names only, never values).
 */
export async function recordImpersonatedAction(input: unknown): Promise<void> {
  const s = await auth().catch(() => null);
  if (!s?.impersonation) return;
  await prisma.auditLog.create({
    data: {
      workspaceId: null, actorUserId: s.user.id, impersonatorUserId: s.impersonation.byUserId,
      action: "admin.impersonation.action", targetType: "User", targetId: s.user.id,
      data: { fields: inputKeys(input) },
    },
  });
}

/** Throws while impersonating: for paying and creating API keys (contracts/admin.md 3.6). */
export async function refuseWhileImpersonating(): Promise<void> {
  const s = await auth().catch(() => null);
  if (s?.impersonation) throw new AdminError("FORBIDDEN", "Not while viewing as someone else");
}
