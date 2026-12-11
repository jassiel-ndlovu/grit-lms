/**
 * /dashboard/onboarding — "How will you use Nexa?" (a/ux/01, section 3):
 * Solo practice or Organisation. Choosing one creates the workspace and
 * starts the trial (A's createWorkspace), then opens the setup steps.
 * Reached from "Create a workspace" in the account menu. Behind ONBOARDING=1 or BILLING=1.
 */

import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { isBillingEnabled, isOnboardingEnabled } from "@/features/billing/errors";
import { OnboardingFrame, StepHeading } from "@/features/courses/components/onboarding-frame";
import { KindChooser } from "@/features/courses/components/onboarding-forms";
import { getViewer } from "@/lib/viewer";
import { TonePanel } from "@/components/ui/nexus";

export const metadata = { title: "Set up Nexa" };

export default async function OnboardingPage() {
  if (!isOnboardingEnabled()) notFound();
  const viewer = await getViewer();
  if (!viewer) redirect("/auth");
  if (!viewer.user.roleConfirmed) redirect("/dashboard/welcome");

  return (
    <OnboardingFrame step={null} trialDays={null}>
      <StepHeading title="How will you use Nexa?" lead="This sets up your organisation on Nexa: its name and how you teach. Only you can see it until you add people." />
      {viewer.user.emailVerified ? (
        <KindChooser billing={isBillingEnabled()} />
      ) : (
        <TonePanel as="p" tone="warning" role="status" className="text-sm">
          Verify your email address first: open the link we sent to {viewer.user.email}.{" "}
          <Link href="/dashboard" className="text-foreground font-medium underline underline-offset-2">
            Back to Nexa
          </Link>
        </TonePanel>
      )}
    </OnboardingFrame>
  );
}
