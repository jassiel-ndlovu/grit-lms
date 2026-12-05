/**
 * What every admin console page checks before it loads anything: someone
 * is signed in, is a Nexa admin (`platformRole`, in any persona, as
 * contracts/admin.md section 1 says) and holds `admin.console`. Anyone else
 * gets a 404, so the console's routes aren't advertised. A's queries check
 * again.
 *
 * Then A's admin sign-in rules (admin.md 8.2a): a session that is too old
 * or idle goes to sign in again, and a network outside the allow-list gets
 * the "not from this network" page. Checking here, before any query, means
 * no page has to catch those errors itself.
 *
 * `perms` says which staff-role permissions the admin holds (Support,
 * Finance, Engineering, Super admin), so pages show only what they can use.
 */

import "server-only";

import { notFound, redirect } from "next/navigation";

import { requireAdmin } from "@/features/admin/console/client";
import { getUserPreferences } from "@/features/users/preferences";
import { DEFAULT_TIME_ZONE, resolveLocale, type DateContext } from "@/lib/datetime";
import { can, getViewer, type Viewer } from "@/lib/viewer";

import { adminPermsOf, type AdminPerms } from "./admin-perms";

export interface AdminPage {
  viewer: Viewer;
  ctx: DateContext;
  perms: AdminPerms;
  /** May act on another Nexa admin (admin.override, Super admin only). */
  canOverride: boolean;
  canImpersonate: boolean;
}

/** "REAUTH_REQUIRED: ..." → its code, for AdminError and anything shaped like it. */
function adminErrorCode(e: unknown): string | null {
  if (!(e instanceof Error)) return null;
  const code = (e as { code?: unknown }).code;
  if (typeof code === "string") return code;
  return /^([A-Z_]+):/.exec(e.message)?.[1] ?? null;
}

/**
 * Runs A's sign-in rules for the current admin; redirects when they fail.
 * Exported for the admin home, which lives at /dashboard.
 */
export async function enforceAdminSignIn(callbackPath: string): Promise<void> {
  try {
    await requireAdmin();
  } catch (e) {
    const code = adminErrorCode(e);
    if (code === "REAUTH_REQUIRED" || code === "UNAUTHENTICATED") redirect(`/auth?reason=admin-session&callbackUrl=${encodeURIComponent(callbackPath)}`);
    if (code === "IP_NOT_ALLOWED") redirect("/dashboard/admin/network");
    throw e;
  }
}

export async function requireAdminPage(callbackPath = "/dashboard"): Promise<AdminPage> {
  const viewer = await getViewer();
  if (!viewer) redirect(`/auth?callbackUrl=${encodeURIComponent(callbackPath)}`);
  if (viewer.user.platformRole !== "NEXA_ADMIN" || !can(viewer, "admin.console")) notFound();
  // Console pages are refused while impersonating (admin.md 3.6).
  if (viewer.impersonatedBy) notFound();
  await enforceAdminSignIn(callbackPath);
  const prefs = await getUserPreferences(viewer.user.id);
  const perms = adminPermsOf(viewer.permissions);
  return {
    viewer,
    ctx: { timeZone: prefs.timeZone ?? DEFAULT_TIME_ZONE, locale: resolveLocale(prefs.preferredLanguage) },
    perms,
    canOverride: perms.override,
    canImpersonate: perms.impersonate,
  };
}
