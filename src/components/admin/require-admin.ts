/**
 * What every admin console page checks before it loads anything: someone
 * is signed in, is a Nexa admin (`platformRole`, in any persona, as
 * contracts/admin.md section 1 says) and holds `admin.console`. Anyone else
 * gets a 404, so the console's routes aren't advertised. A's queries check
 * again.
 */

import "server-only";

import { notFound, redirect } from "next/navigation";

import { getUserPreferences } from "@/features/users/preferences";
import { DEFAULT_TIME_ZONE, resolveLocale, type DateContext } from "@/lib/datetime";
import { can, getViewer, type Viewer } from "@/lib/viewer";

export interface AdminPage {
  viewer: Viewer;
  ctx: DateContext;
  /** Destructive and money actions (admin.override). */
  canOverride: boolean;
  canImpersonate: boolean;
}

export async function requireAdminPage(callbackPath = "/dashboard"): Promise<AdminPage> {
  const viewer = await getViewer();
  if (!viewer) redirect(`/auth?callbackUrl=${encodeURIComponent(callbackPath)}`);
  if (viewer.user.platformRole !== "NEXA_ADMIN" || !can(viewer, "admin.console")) notFound();
  // Console pages are refused while impersonating (admin.md 3.6).
  if (viewer.impersonatedBy) notFound();
  const prefs = await getUserPreferences(viewer.user.id);
  return {
    viewer,
    ctx: { timeZone: prefs.timeZone ?? DEFAULT_TIME_ZONE, locale: resolveLocale(prefs.preferredLanguage) },
    canOverride: can(viewer, "admin.override"),
    canImpersonate: can(viewer, "admin.impersonate"),
  };
}
