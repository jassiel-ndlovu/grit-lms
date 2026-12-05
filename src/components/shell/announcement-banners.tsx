"use client";

/**
 * Nexa's announcements at the top of every page (contracts/admin.md 8.9,
 * 8.10a). Notices are grey, warnings and maintenance amber. Maintenance
 * can't be closed. Closing hides the banner at once and tells the server,
 * so it stays closed on every device.
 */

import * as React from "react";
import Link from "next/link";
import { Info, TriangleAlert, Wrench, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { dismissAnnouncement } from "@/features/notifications/announcements/actions";
import { cn } from "@/lib/utils";

export type BannerAnnouncement = {
  id: string;
  kind: "INFO" | "WARNING" | "MAINTENANCE";
  title: string;
  body: string;
  linkUrl: string | null;
  dismissible: boolean;
};

const TONE = {
  INFO: "border-border bg-muted text-foreground",
  WARNING: "border-warning/40 bg-warning/10 text-warning",
  MAINTENANCE: "border-warning/40 bg-warning/10 text-warning",
} as const;

const ICON = { INFO: Info, WARNING: TriangleAlert, MAINTENANCE: Wrench } as const;

/** In-app paths open in place; https links open in a new tab. */
function isInternal(url: string): boolean {
  return url.startsWith("/") && !url.startsWith("//");
}

export function AnnouncementBanners({ items }: { items: BannerAnnouncement[] }) {
  const [closed, setClosed] = React.useState<string[]>([]);
  const shown = items.filter((a) => !closed.includes(a.id));
  if (shown.length === 0) return null;

  function close(id: string) {
    setClosed((c) => [...c, id]);
    // Best effort: if it fails, the banner comes back on the next page load.
    void dismissAnnouncement({ id }).catch(() => undefined);
  }

  return (
    <>
      {shown.map((a) => {
        const Icon = ICON[a.kind];
        const closable = a.kind !== "MAINTENANCE" && a.dismissible;
        return (
          <section
            key={a.id}
            role={a.kind === "INFO" ? "status" : "alert"}
            aria-label={a.title}
            className={cn("flex flex-wrap items-start gap-x-3 gap-y-1 border-b px-4 py-2 text-sm", TONE[a.kind])}
          >
            <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
            <p className="min-w-0 flex-1">
              <span className="font-medium">{a.title}</span> <span className="text-foreground/80 whitespace-pre-line">{a.body}</span>
              {a.linkUrl ? (
                <>
                  {" "}
                  {isInternal(a.linkUrl) ? (
                    <Link className="font-medium underline underline-offset-2" href={a.linkUrl}>More</Link>
                  ) : (
                    <a className="font-medium underline underline-offset-2" href={a.linkUrl} target="_blank" rel="noopener noreferrer">
                      More<span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  )}
                </>
              ) : null}
            </p>
            {closable ? (
              <Button type="button" size="icon" variant="ghost" className="-my-1 size-7 shrink-0" onClick={() => close(a.id)} aria-label={`Close “${a.title}”`}>
                <X aria-hidden className="size-4" />
              </Button>
            ) : null}
          </section>
        );
      })}
    </>
  );
}
