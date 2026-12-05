/**
 * hasService (docs/revamp/contracts/services.md, "API" and "Rules").
 * Server only. The static catalogue is re-exported for clients from
 * ./catalogue.ts.
 *
 * With BILLING off (production today) every v1 key is on and parked or
 * later keys are off, so gating a feature with hasService changes nothing
 * until billing ships. Two things apply even then: feature flags, read
 * first (contracts/admin.md 8.4), and a Nexa admin's hard-stop cap (8.3).
 */

import "server-only";

import { cache } from "react";

import { prisma } from "@/lib/db";
import type { Viewer } from "@/lib/viewer";

import { capBlock } from "./caps";
import { SERVICES, isServiceKey, type ServiceKey } from "./catalogue";
import { loadCourseBilling } from "./data";
import { isBillingEnabled } from "./errors";
import { isFlagOn, loadFlags } from "./flag-data";

export { SERVICES, type ServiceInfo, type ServiceKey, type Tier } from "./catalogue";

function viewerSeesWorkspace(viewer: Viewer, workspaceId: string): boolean {
  return (
    viewer.workspace?.id === workspaceId ||
    viewer.workspaces.some((w) => w.id === workspaceId) ||
    viewer.children.some((c) => c.workspaces.some((w) => w.id === workspaceId))
  );
}

/** Hard-stop caps reached this period, per workspace and meter. Cached per request. */
const capReached = cache(async (workspaceId: string, meter: "AI_MARKS" | "API_REQUESTS" | "AI_SPEND_CENTS"): Promise<boolean> =>
  (await capBlock(prisma, workspaceId, meter)) !== null);

/** AI services: also off once the workspace's AI spend limit is reached. */
const AI_KEYS: ReadonlySet<string> = new Set(["ai-assist", "ai-marking", "study-assistant"]);

/**
 * True when the service is usable on this course for this viewer right now.
 * Never throws for a missing course: returns false. Does not check
 * READ_ONLY (rule 5): it answers "is the feature on".
 */
export async function hasService(viewer: Viewer, courseId: string, key: ServiceKey): Promise<boolean> {
  if (!isServiceKey(key)) return false;
  const s = SERVICES[key];
  if (s.status !== "v1") return false;

  // Flags first, billing or not. A key nobody has flagged costs no lookup
  // (a workspace override always comes with a flag row).
  let course = null;
  if ((await loadFlags()).has(key)) {
    course = await loadCourseBilling(courseId);
    if (!course || !(await isFlagOn(key, course.workspaceId))) return false;
  }
  if (AI_KEYS.has(key)) {
    course ??= await loadCourseBilling(courseId);
    if (course && (await capReached(course.workspaceId, "AI_SPEND_CENTS"))) return false;
  }
  if (!isBillingEnabled()) return true;

  course ??= await loadCourseBilling(courseId);
  if (!course || !viewerSeesWorkspace(viewer, course.workspaceId)) return false;
  if (s.kind === "basic") return true;
  if (!course.enabledKeys.includes(key)) return false;
  if (s.meter === "AI_MARKS" || s.meter === "API_REQUESTS") {
    return !(await capReached(course.workspaceId, s.meter));
  }
  return true;
}
