/**
 * Words and URL filters for the admin workspace screens. Pure
 * (scripts/check-admin-ui.ts).
 */

import type { StatusTone } from "@/components/shell/status-chip";

import type { FilterSpec } from "../url-state";

export const BILLING_STATES = ["TRIAL", "ACTIVE", "PAST_DUE", "READ_ONLY", "COMPED", "CANCELLED"] as const;
export type BillingStateKey = (typeof BILLING_STATES)[number];
export const BILLING_STATE_LABEL: Record<BillingStateKey, string> = {
  TRIAL: "Trial",
  ACTIVE: "Paying",
  PAST_DUE: "Past due",
  READ_ONLY: "Read-only",
  COMPED: "Free of charge",
  CANCELLED: "Cancelled",
};
export const BILLING_STATE_TONE: Record<BillingStateKey, StatusTone> = {
  TRIAL: "info",
  ACTIVE: "success",
  PAST_DUE: "warning",
  READ_ONLY: "danger",
  COMPED: "neutral",
  CANCELLED: "neutral",
};
export const stateLabel = (s: string) => BILLING_STATE_LABEL[s as BillingStateKey] ?? s.toLowerCase().replace(/_/g, " ");
export const stateTone = (s: string): StatusTone => BILLING_STATE_TONE[s as BillingStateKey] ?? "neutral";

export const TIERS = ["CORE", "PLUS", "PRO"] as const;
export const KIND_WS_LABEL = { ORGANISATION: "Organisation", SOLO: "Solo tutor" } as const;

export const WORKSPACE_FILTERS = {
  q: { kind: "text", max: 120 },
  kind: { kind: "enum", values: ["ORGANISATION", "SOLO"] },
  state: { kind: "enum", values: BILLING_STATES },
  tier: { kind: "enum", values: TIERS },
  suspended: { kind: "enum", values: ["yes", "no"] },
  cursor: { kind: "text", max: 200 },
} satisfies Record<string, FilterSpec>;

export function workspaceQueryInput(f: Record<keyof typeof WORKSPACE_FILTERS, string | undefined>, limit = 50) {
  return {
    q: f.q,
    kind: f.kind as "ORGANISATION" | "SOLO" | undefined,
    state: f.state as BillingStateKey | undefined,
    tier: f.tier as (typeof TIERS)[number] | undefined,
    suspended: f.suspended === "yes" ? true : f.suspended === "no" ? false : undefined,
    cursor: f.cursor,
    limit,
  };
}
