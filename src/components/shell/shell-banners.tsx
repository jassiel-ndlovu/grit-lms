/**
 * ShellBanners: everything in AppShell's banner slot, in order.
 *
 * 1. The impersonation banner (B's, contracts/admin.md 3.6), with a live
 *    timer and Stop. A agreed (5 Dec) that B drops the "impersonation" item
 *    from A's accountBannersFor, so it isn't shown twice.
 * 2. A suspended organisation (admin.md 3.3: `viewer.workspace.suspended`).
 * 3. Nexa's announcements (admin.md 8.9, 8.10a: getActiveAnnouncements),
 *    maintenance first. If they can't be read, the page still loads.
 * 4. A's other account banners (verify email, billing), drawn as
 *    AccountBanners draws them.
 *
 * Server component.
 */

import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { PauseCircle } from "lucide-react";

import { ImpersonationBanner } from "@/components/admin/impersonation-banner";
import { AnnouncementBanners, type BannerAnnouncement } from "@/components/shell/announcement-banners";
import { Button } from "@/components/ui/button";
import { getActiveAnnouncements } from "@/features/notifications/announcements/actions";
import { accountBannersFor, type BannerTone } from "@/features/workspaces/account-banners";
import { ResendVerificationButton } from "@/features/workspaces/components/resend-verification-button";
import type { Viewer } from "@/lib/viewer-core";
import { cn } from "@/lib/utils";

const TONE: Record<BannerTone, string> = {
  danger: "border-destructive/40 bg-destructive/10 text-destructive",
  warning: "border-warning/40 bg-warning/10 text-warning",
  info: "border-border bg-muted text-foreground",
};

/** Read without depending on A's Draft 1 viewer type landing first. */
function isSuspended(viewer: Viewer): boolean {
  const w = viewer.workspace as (Viewer["workspace"] & { suspended?: boolean }) | null;
  return w?.suspended === true;
}

async function announcementsSafe(): Promise<BannerAnnouncement[]> {
  try {
    return await getActiveAnnouncements();
  } catch (e) {
    unstable_rethrow(e);
    return [];
  }
}

export async function ShellBanners({ viewer, now }: { viewer: Viewer; now?: Date }) {
  const others = accountBannersFor(viewer, now).filter((b) => b.id !== "impersonation");
  const imp = viewer.impersonatedBy;
  const suspended = isSuspended(viewer);
  const announcements = await announcementsSafe();
  if (!imp && !suspended && others.length === 0 && announcements.length === 0) return null;

  return (
    <div className="flex flex-col">
      {imp ? <ImpersonationBanner personName={viewer.user.name} adminName={imp.name} endsAt={imp.endsAt} /> : null}
      {suspended ? (
        <div role="alert" className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm", TONE.danger)}>
          <PauseCircle aria-hidden className="size-4 shrink-0" />
          <p className="min-w-0 flex-1">
            {viewer.workspace?.name ?? "This organisation"} is paused by Nexa. You can see everything but can&apos;t make changes, and parents can&apos;t pay online. Contact Nexa support to have it resumed.
          </p>
          <Button asChild size="sm" variant="outline">
            <Link href="/dashboard/help">Contact support</Link>
          </Button>
        </div>
      ) : null}
      <AnnouncementBanners items={announcements} />
      {others.map((b) => (
        <div
          key={b.id}
          role={b.tone === "info" ? "status" : "alert"}
          className={cn("flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2 text-sm", TONE[b.tone])}
        >
          <p className="min-w-0 flex-1">{b.message}</p>
          {b.actions.length > 0 ? (
            <div className="flex shrink-0 gap-2">
              {b.actions.map((a) =>
                a.kind === "link" ? (
                  <Button key={a.label} asChild size="sm" variant="outline">
                    <Link href={a.href}>{a.label}</Link>
                  </Button>
                ) : (
                  <ResendVerificationButton key={a.label} label={a.label} />
                ),
              )}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}
