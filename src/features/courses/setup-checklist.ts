/**
 * What the home page's "Finish setting up" list shows (a/ux/01, section 4),
 * from A's getOnboarding (viewer.md Draft 1.31). Only for someone who runs
 * a workspace in its trial, and not once they hide it (dismissOnboarding,
 * saved for the workspace). Server only.
 */

import "server-only";

import { isBillingEnabled, isOnboardingEnabled } from "@/features/billing/errors";
import { getOnboarding } from "@/features/workspaces/onboarding-queries";
import type { Viewer } from "@/lib/viewer";

import { checklist } from "./lib/onboarding-ui";

export async function setupChecklistFor(viewer: Viewer | null) {
  if (!viewer?.workspace || !isOnboardingEnabled()) return null;
  const o = await getOnboarding().catch(() => null);
  if (!o || o.billingState !== "TRIAL" || o.dismissedAt || o.allDone) return null;
  const list = checklist({
    named: o.steps.business,
    hasSubjects: o.steps.subjects,
    hasCourse: o.steps.course,
    hasStudents: o.steps.students,
    // Payouts open with billing.
    payouts: isBillingEnabled() ? o.steps.payouts : "not-mine",
  });
  if (list.done === list.total) return null;
  return { workspaceId: o.workspaceId, items: list.items };
}
