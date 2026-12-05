/**
 * Feature flags, database side (docs/revamp/contracts/admin.md 8.4). Read
 * once per request through `cache`. Server only.
 */

import "server-only";

import { cache } from "react";

import { prisma } from "@/lib/db";

import { flagOn, type FlagRow } from "./flags";

export const loadFlags = cache(async (): Promise<Map<string, FlagRow>> => {
  const rows = await prisma.featureFlag.findMany({ select: { key: true, killed: true, rolloutBps: true } });
  return new Map(rows.map((r) => [r.key, { killed: r.killed, rolloutBps: r.rolloutBps }]));
});

export const loadWorkspaceFlags = cache(async (workspaceId: string): Promise<Map<string, boolean>> => {
  const rows = await prisma.featureFlagWorkspace.findMany({ where: { workspaceId }, select: { key: true, enabled: true } });
  return new Map(rows.map((r) => [r.key, r.enabled]));
});

/** Whether a flag is on for a workspace. A key nobody has flagged is on. */
export async function isFlagOn(key: string, workspaceId: string): Promise<boolean> {
  const flag = (await loadFlags()).get(key);
  const override = (await loadWorkspaceFlags(workspaceId)).get(key);
  if (!flag && override === undefined) return true;
  return flagOn(flag, override, key, workspaceId);
}
