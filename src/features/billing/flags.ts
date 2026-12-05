/**
 * Feature flags, the pure rule (docs/revamp/contracts/admin.md 8.4 and
 * services.md, "Feature flags"). The database side is ./flag-data.ts.
 *
 *   1. Killed: off.
 *   2. A workspace row exists: that row decides.
 *   3. Otherwise on when hash(key + ":" + workspaceId) mod 10000 < rolloutBps.
 *      The hash is the first 4 bytes of SHA-256, unsigned, so a workspace
 *      stays in or out of a rollout across deploys.
 *   4. No flag row at all: on.
 */

import { createHash } from "node:crypto";

export type FlagRow = { killed: boolean; rolloutBps: number };
export type FlagWhy = "killed" | "override" | "rollout" | "none";

/** Where a workspace falls in a rollout, 0 to 9999. */
export function flagBucket(key: string, workspaceId: string): number {
  return createHash("sha256").update(`${key}:${workspaceId}`).digest().readUInt32BE(0) % 10_000;
}

export function flagDecision(flag: FlagRow | null | undefined, override: boolean | null | undefined, key: string, workspaceId: string): { on: boolean; why: FlagWhy } {
  if (!flag) return override == null ? { on: true, why: "none" } : { on: override, why: "override" };
  if (flag.killed) return { on: false, why: "killed" };
  if (override != null) return { on: override, why: "override" };
  return { on: flagBucket(key, workspaceId) < flag.rolloutBps, why: "rollout" };
}

export function flagOn(flag: FlagRow | null | undefined, override: boolean | null | undefined, key: string, workspaceId: string): boolean {
  return flagDecision(flag, override, key, workspaceId).on;
}
