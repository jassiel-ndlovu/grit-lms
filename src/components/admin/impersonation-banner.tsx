"use client";

/**
 * The banner on every page while a Nexa admin views Nexa as someone else
 * (contracts/admin.md 3.6). It can't be closed: it shows whose account this
 * is, the minutes left (live), what's blocked, and Stop. Stop goes through
 * A's GET /api/admin/impersonation/stop, which also works once the time
 * has run out, and lands back on the account's admin page.
 */

import * as React from "react";
import { Eye, LogOut } from "lucide-react";

import { Button } from "@/components/ui/button";

import { minutesLeft } from "./impersonation-time";

export const STOP_IMPERSONATION_HREF = "/api/admin/impersonation/stop";

export function ImpersonationBanner({ personName, adminName, endsAt }: { personName: string; adminName: string; endsAt: string }) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  const left = minutesLeft(endsAt, now);
  return (
    <div
      role="alert"
      data-slot="impersonation-banner"
      className="bg-destructive text-primary-foreground sticky top-0 z-50 flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm"
    >
      <Eye aria-hidden className="size-4 shrink-0" />
      <p className="min-w-0 flex-1">
        <strong className="font-semibold">Viewing as {personName}</strong>
        <span className="max-sm:hidden">
          {" "}
          · {adminName}, Nexa admin · Payments, passwords, email and two-factor changes are blocked
        </span>
      </p>
      <span className="font-medium tabular-nums">{left <= 0 ? "Time's up" : `${left} min left`}</span>
      <Button asChild size="sm" variant="secondary" className="h-7">
        {/* A full page load, so the server swaps the session back. */}
        <a href={STOP_IMPERSONATION_HREF}>
          <LogOut aria-hidden className="size-3.5" /> Stop viewing
        </a>
      </Button>
    </div>
  );
}
