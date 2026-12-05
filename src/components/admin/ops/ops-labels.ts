/**
 * Labels and URL filter specs for the Nexa admin operations screens
 * (contracts/admin.md 5). Pure (scripts/check-admin-ui.ts).
 */

import type { StatusTone } from "@/components/shell/status-chip";

import type { FilterSpec } from "../url-state";

type Label = { label: string; tone: StatusTone };

export const EMAIL_STATUS: Record<string, Label> = {
  QUEUED: { label: "Queued", tone: "info" },
  SENDING: { label: "Sending", tone: "info" },
  SENT: { label: "Sent", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
  SUPPRESSED: { label: "Suppressed", tone: "neutral" },
};
export const WEBHOOK_STATUS: Record<string, Label> = {
  PENDING: { label: "Pending", tone: "info" },
  SENDING: { label: "Sending", tone: "info" },
  SENT: { label: "Delivered", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
};

const CURSOR: FilterSpec = { kind: "text", max: 200 };

export const EMAIL_FILTERS = {
  to: { kind: "text", max: 254 },
  status: { kind: "enum", values: Object.keys(EMAIL_STATUS) },
  template: { kind: "text", max: 80 },
  workspaceId: { kind: "id" },
  from: { kind: "date" },
  until: { kind: "date" },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

export const JOB_RUN_FILTERS = {
  job: { kind: "text", max: 80 },
  ok: { kind: "enum", values: ["yes", "no"] },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

export const WEBHOOK_FILTERS = {
  status: { kind: "enum", values: Object.keys(WEBHOOK_STATUS) },
  workspaceId: { kind: "id" },
  endpointId: { kind: "id" },
  cursor: CURSOR,
} satisfies Record<string, FilterSpec>;

export const RATE_LIMIT_FILTERS = {
  q: { kind: "text", max: 120 },
  within: { kind: "enum", values: ["15", "60", "360", "1440"] },
} satisfies Record<string, FilterSpec>;

/** An `until` date in the URL (yyyy-mm-dd, inclusive) as the next midnight, for a `lt` query. */
export function untilExclusive(d: string | undefined): string | undefined {
  if (!d) return undefined;
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isNaN(t) ? undefined : new Date(t + 86_400_000).toISOString();
}

/** "every 15 minutes" from a cron string, for the common shapes; the raw string otherwise. */
export function scheduleWords(cron: string): string {
  const [m, h, dom, mon, dow] = cron.trim().split(/\s+/);
  if (!dow) return cron;
  const step = /^\*\/(\d+)$/;
  if (step.test(m) && h === "*" && dom === "*" && mon === "*" && dow === "*") return `every ${m.match(step)![1]} minutes`;
  if (m === "*" && h === "*" && dom === "*" && mon === "*" && dow === "*") return "every minute";
  if (/^\d+$/.test(m) && h === "*" && dom === "*") return `hourly at :${m.padStart(2, "0")}`;
  if (/^\d+$/.test(m) && /^\d+$/.test(h) && dom === "*" && mon === "*" && dow === "*") return `daily at ${h.padStart(2, "0")}:${m.padStart(2, "0")} UTC`;
  return cron;
}

/** 45 → "45 minutes", 200 → "3 hours", 18603 → "13 days". */
export function waitWords(minutes: number): string {
  if (minutes < 120) return `${minutes} minutes`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} hours`;
  return `${Math.round(minutes / 1440)} days`;
}
