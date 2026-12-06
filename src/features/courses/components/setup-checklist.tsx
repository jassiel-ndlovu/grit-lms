"use client";

/**
 * "Finish setting up" on the home page (a/ux/01, section 4) for whoever
 * runs a workspace in its trial. What's done comes from the server; the ×
 * hides it for the workspace (dismissOnboarding), on every device. It goes
 * away by itself once everything is done.
 */

import * as React from "react";
import Link from "next/link";
import { Check, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { TonePanel } from "@/components/ui/nexus";
import { ProgressBar } from "@/components/ui/progress-bar";
import { dismissOnboarding } from "@/features/workspaces/actions";

import { stepHref, type OnboardingStep } from "../lib/onboarding-ui";

type Item = { key: OnboardingStep; label: string; done: boolean };

const ACTION: Record<OnboardingStep, string> = { business: "Name", subjects: "Choose", course: "Create", students: "Add", payouts: "Connect" };

// workspaceId stays in the props for the home page's call; the server already scopes the list to it.
export function SetupChecklist({ items }: { workspaceId: string; items: Item[] }) {
  const [hidden, setHidden] = React.useState(false);
  const done = items.filter((i) => i.done).length;
  if (hidden || done === items.length) return null;

  async function dismiss() {
    setHidden(true);
    const res = await dismissOnboarding({ dismissed: true });
    if (!res?.data) {
      setHidden(false);
      toast.error("We couldn't hide the list. Try again.");
    }
  }

  return (
    <TonePanel as="section" tone="accent" aria-labelledby="setup-heading" className="space-y-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="setup-heading" className="text-foreground text-sm font-semibold">
            Finish setting up
          </h2>
          <p className="text-muted-foreground text-xs">
            {done} of {items.length} done
          </p>
          <ProgressBar label="Setup" value={done} max={items.length} valueText={`${done} of ${items.length} done`} className="mt-2 w-40" />
        </div>
        <Button variant="ghost" size="icon" className="size-8" onClick={() => void dismiss()} aria-label="Hide the setup list">
          <X aria-hidden className="size-4" />
        </Button>
      </div>
      <ul className="divide-border divide-y text-sm">
        {items.map((i) => (
          <li key={i.key} className="flex items-center justify-between gap-3 py-2">
            <span className="flex items-center gap-2">
              {i.done ? (
                <span className="bg-primary text-primary-foreground grid size-5 place-items-center rounded-full">
                  <Check aria-hidden className="size-3" />
                </span>
              ) : (
                <span aria-hidden className="border-border size-5 rounded-full border" />
              )}
              <span className={i.done ? "text-muted-foreground" : "text-foreground"}>
                {i.label}
                <span className="sr-only">{i.done ? " (done)" : " (to do)"}</span>
              </span>
            </span>
            {i.done ? null : (
              <Button asChild variant="outline" size="sm">
                <Link href={stepHref(i.key)}>{ACTION[i.key]}</Link>
              </Button>
            )}
          </li>
        ))}
      </ul>
    </TonePanel>
  );
}
