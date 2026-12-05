/**
 * Feature flags in words (contracts/admin.md 8.11a). Pure
 * (scripts/check-admin-ui.ts).
 */

import type { StatusTone } from "@/components/shell/status-chip";

/** A flag's state across Nexa, with a chip tone. */
export function flagState(f: { killed: boolean; rolloutBps: number; exists: boolean }): { label: string; tone: StatusTone } {
  if (f.killed) return { label: "Off everywhere", tone: "danger" };
  if (!f.exists || f.rolloutBps >= 10_000) return { label: "On everywhere", tone: "success" };
  if (f.rolloutBps <= 0) return { label: "Off, except overrides", tone: "warning" };
  return { label: `On for ${f.rolloutBps / 100}% of workspaces`, tone: "info" };
}

export const FLAG_WHY: Record<string, string> = {
  killed: "Switched off everywhere",
  override: "Set for this workspace",
  rollout: "By the rollout",
};

/** Rollout as typed ("25", "12.5%") → basis points; null when not 0 to 100. */
export function rolloutToBps(s: string): number | null {
  const t = s.replace(/[\s%]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const bps = Math.round(Number(t) * 100);
  return bps <= 10_000 ? bps : null;
}
