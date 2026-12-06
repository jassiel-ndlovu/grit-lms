/**
 * The setup list on the home page (a/ux/01, section 4; contract viewer.md,
 * "Onboarding"). Server only.
 */

import "server-only";

import { getViewer } from "@/lib/viewer";
import { can } from "@/lib/viewer-core";

import { onboardingFor } from "./onboarding";

/**
 * Which setup steps are done in the active workspace, and whether someone
 * hid the list (dismissOnboarding). Null for anyone without
 * `workspace.settings`, or with no workspace: they never see the list.
 */
export async function getOnboarding() {
  const viewer = await getViewer();
  if (!viewer?.workspace || !can(viewer, "workspace.settings")) return null;
  return onboardingFor(viewer.workspace.id, { userName: viewer.user.name, canConnectPayouts: can(viewer, "payouts.connect") });
}
