/**
 * Privacy and support in words (contracts/admin.md 8.12 to 8.14a): data
 * requests, retention rules, legal holds and the support queue's timers.
 * Pure (scripts/check-admin-ui.ts).
 */

import type { StatusTone } from "@/components/shell/status-chip";

import type { FilterSpec } from "../url-state";

/* Data requests ------------------------------------------------------------ */

export const DR_STATUSES = ["RECEIVED", "VERIFYING", "IN_PROGRESS", "DONE", "REFUSED"] as const;
export type DrStatus = (typeof DR_STATUSES)[number];

export const DR_STATUS: Record<DrStatus, { label: string; tone: StatusTone }> = {
  RECEIVED: { label: "Received", tone: "warning" },
  VERIFYING: { label: "Checking who asked", tone: "warning" },
  IN_PROGRESS: { label: "In progress", tone: "info" },
  DONE: { label: "Done", tone: "success" },
  REFUSED: { label: "Refused", tone: "neutral" },
};

export const DR_KIND = { EXPORT: "Copy of their data", DELETION: "Delete their account" } as const;
export const DR_VIA = { SELF: "They did it themselves", SUPPORT: "Support query", EMAIL: "Email" } as const;

export const DR_FILTERS = {
  status: { kind: "enum", values: DR_STATUSES },
  kind: { kind: "enum", values: ["EXPORT", "DELETION"] },
  overdue: { kind: "enum", values: ["yes"] },
  userId: { kind: "id" },
  assignedToId: { kind: "id" },
  cursor: { kind: "text", max: 200 },
} satisfies Record<string, FilterSpec>;

export const isOpenDr = (s: DrStatus) => s !== "DONE" && s !== "REFUSED";

/** The law gives 30 days. "12 days left", "Due today", "3 days late". */
export function daysLeftWords(days: number): { text: string; tone: StatusTone } {
  if (days < 0) return { text: `${-days} ${days === -1 ? "day" : "days"} late`, tone: "danger" };
  if (days === 0) return { text: "Due today", tone: "danger" };
  if (days <= 7) return { text: `${days} ${days === 1 ? "day" : "days"} left`, tone: "warning" };
  return { text: `${days} days left`, tone: "neutral" };
}

/**
 * What can be done with an open request next, in order. Requests by email
 * or support must be verified before they run; self-service ones already
 * were, by signing in.
 */
export function drNextSteps(r: { status: DrStatus; via: "SELF" | "SUPPORT" | "EMAIL"; verifiedAt: string | null }): Array<"verify" | "run" | "refuse" | "assign"> {
  if (!isOpenDr(r.status)) return [];
  const verified = r.via === "SELF" || !!r.verifiedAt;
  return verified ? ["run", "assign", "refuse"] : ["verify", "assign", "refuse"];
}

/** A completion record in words. Unknown shapes come back null so the raw JSON shows. */
export function completionWords(c: unknown): string | null {
  if (!c || typeof c !== "object") return null;
  const o = c as Record<string, unknown>;
  if (typeof o.scheduledFor === "string") return `Deletion scheduled for ${o.scheduledFor.slice(0, 10)}`;
  if (typeof o.deletedAt === "string") return `Deleted ${o.deletedAt.slice(0, 10)}; invoices and payments kept under “Former user”`;
  if (o.counts && typeof o.counts === "object") {
    const n = Object.values(o.counts as Record<string, unknown>).reduce<number>((t, v) => t + (typeof v === "number" ? v : 0), 0);
    return `Exported ${n.toLocaleString("en-ZA")} records`;
  }
  return null;
}

/* Retention ---------------------------------------------------------------- */

/** 1 → "1 day", 90 → "90 days", 365 → "1 year", 1826 → "5 years", 730 → "2 years". */
export function keepWords(days: number): string {
  if (days >= 365 && Math.abs(days / 365.25 - Math.round(days / 365.25)) < 0.02) {
    const y = Math.round(days / 365.25);
    return `${y} ${y === 1 ? "year" : "years"}`;
  }
  return `${days.toLocaleString("en-ZA")} ${days === 1 ? "day" : "days"}`;
}

/* Legal holds -------------------------------------------------------------- */

export const HOLD_FILTERS = {
  show: { kind: "enum", values: ["all", "released"] },
  userId: { kind: "id" },
  workspaceId: { kind: "id" },
  cursor: { kind: "text", max: 200 },
} satisfies Record<string, FilterSpec>;

/* Support queue ------------------------------------------------------------ */

export const SUPPORT_STATUSES = ["OPEN", "ANSWERED", "CLOSED"] as const;
export const SUPPORT_STATUS: Record<(typeof SUPPORT_STATUSES)[number], { label: string; tone: StatusTone }> = {
  OPEN: { label: "Waiting for us", tone: "warning" },
  ANSWERED: { label: "Answered", tone: "info" },
  CLOSED: { label: "Closed", tone: "neutral" },
};

export const SUPPORT_TOPICS = ["ACCOUNT", "CLASSES", "TESTS", "PAYMENTS", "SUBSCRIPTION", "APP", "OTHER"] as const;
export type SupportTopicKey = (typeof SUPPORT_TOPICS)[number];
/** Short names for tables; the long ones the person chose from are in support-rules. */
export const TOPIC_SHORT: Record<SupportTopicKey, string> = {
  ACCOUNT: "Account",
  CLASSES: "Classes",
  TESTS: "Tests and marks",
  PAYMENTS: "Fees",
  SUBSCRIPTION: "Nexa plan",
  APP: "The app",
  OTHER: "Other",
};

export const ROUTE_LABEL = { NEXA: "Nexa", WORKSPACE: "Workspace" } as const;

export const SUPPORT_FILTERS = {
  status: { kind: "enum", values: SUPPORT_STATUSES },
  topic: { kind: "enum", values: SUPPORT_TOPICS },
  route: { kind: "enum", values: ["NEXA", "WORKSPACE"] },
  assignedToId: { kind: "text", max: 64 },
  overdue: { kind: "enum", values: ["yes"] },
  cursor: { kind: "text", max: 200 },
} satisfies Record<string, FilterSpec>;

export const METRIC_GROUPS = { topic: "Topic", route: "Who answers", assignee: "Assigned to" } as const;

export const METRIC_FILTERS = {
  groupBy: { kind: "enum", values: ["route", "assignee"] },
  from: { kind: "date" },
  to: { kind: "date" },
} satisfies Record<string, FilterSpec>;

/** A business day is 08:00 to 17:00, so 540 minutes. */
const DAY = 540;

/** Business minutes in words: 45 → "45 min", 200 → "3 h 20 min", 1080 → "2 days", 1320 → "2 days 4 h". */
export function businessWords(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return "—";
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  if (m < DAY) {
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  }
  const d = Math.floor(m / DAY);
  const h = Math.floor((m % DAY) / 60);
  return `${d} ${d === 1 ? "day" : "days"}${h ? ` ${h} h` : ""}`;
}

/** The queue's assignee filter: an id, "none", or nothing. */
export function readAssignee(v: string | undefined): string | "none" | undefined {
  if (!v) return undefined;
  if (v === "none") return "none";
  return /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : undefined;
}
