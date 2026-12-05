/**
 * Trust and safety in words (contracts/admin.md 8.9, 8.10a): sign-in
 * events, blocked addresses, flagged study chats and announcements. Pure
 * (scripts/check-admin-ui.ts).
 */

import type { StatusTone } from "@/components/shell/status-chip";

import type { FilterSpec } from "../url-state";

/* Sign-in events ----------------------------------------------------------- */

export const AUTH_KINDS = ["SIGN_IN_FAILED", "SIGN_IN_OK", "SIGN_UP", "LOCKED", "UNLOCKED", "BLOCKED_IP"] as const;
export type AuthKindKey = (typeof AUTH_KINDS)[number];

export const AUTH_KIND: Record<AuthKindKey, { label: string; tone: StatusTone }> = {
  SIGN_IN_FAILED: { label: "Failed sign-in", tone: "warning" },
  SIGN_IN_OK: { label: "Signed in", tone: "neutral" },
  SIGN_UP: { label: "Signed up", tone: "info" },
  LOCKED: { label: "Locked", tone: "danger" },
  UNLOCKED: { label: "Unlocked", tone: "success" },
  BLOCKED_IP: { label: "Refused: blocked address", tone: "danger" },
};

export const VELOCITY_HOURS = [
  { value: "24", label: "Last 24 hours" },
  { value: "48", label: "Last 48 hours" },
  { value: "168", label: "Last 7 days" },
] as const;

export const SIGNIN_FILTERS = {
  kind: { kind: "enum", values: AUTH_KINDS },
  ip: { kind: "text", max: 64 },
  userId: { kind: "id" },
  from: { kind: "date" },
  to: { kind: "date" },
  hours: { kind: "enum", values: ["24", "168"] },
  cursor: { kind: "text", max: 200 },
} satisfies Record<string, FilterSpec>;

/** A short browser name from a user agent, or the start of it. */
export function agentWords(ua: string | null | undefined): string {
  if (!ua) return "—";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : null;
  const br = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  if (br || os) return [br, os].filter(Boolean).join(" on ");
  return ua.length > 40 ? `${ua.slice(0, 40)}…` : ua;
}

/* Blocked addresses -------------------------------------------------------- */

export const BLOCKED_FILTERS = {
  show: { kind: "enum", values: ["all"] },
} satisfies Record<string, FilterSpec>;

const V4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

/**
 * Why an address or range can't be blocked, or null. The server has the
 * last word (it normalises the range); this catches typing slips early.
 */
export function cidrProblem(raw: string): string | null {
  const s = raw.trim();
  if (!s) return "Give an address or a range.";
  const [addr, bits, extra] = s.split("/");
  if (extra !== undefined) return "Give an address or a range such as 203.0.113.0/24.";
  const v4 = V4.test(addr);
  const v6 = !v4 && addr.includes(":") && /^[0-9a-fA-F:.]+$/.test(addr);
  if (!v4 && !v6) return "Give an address or a range such as 203.0.113.0/24.";
  if (bits === undefined) return null;
  if (!/^\d{1,3}$/.test(bits)) return "The range size after / must be a number.";
  const n = Number(bits);
  if (n === 0) return "A /0 range would block everyone.";
  if (n > (v4 ? 32 : 128)) return `The range size can be at most ${v4 ? 32 : 128}.`;
  if (v4 && n < 8) return "That range is too wide; block at most a /8.";
  return null;
}

/* Flagged study chats ------------------------------------------------------ */

export const CONCERN: Record<string, { label: string; tone: StatusTone }> = {
  safety: { label: "Safety", tone: "danger" },
  wellbeing: { label: "Wellbeing", tone: "warning" },
  integrity: { label: "Honesty", tone: "info" },
};

export const concernOf = (c: string | null | undefined) => (c && CONCERN[c]) || { label: "Flagged", tone: "neutral" as StatusTone };

export const CHAT_FILTERS = {
  workspaceId: { kind: "id" },
  from: { kind: "date" },
  to: { kind: "date" },
  cursor: { kind: "text", max: 200 },
} satisfies Record<string, FilterSpec>;

/* Announcements ------------------------------------------------------------ */

export type AnnouncementKindKey = "INFO" | "WARNING" | "MAINTENANCE";

export const ANNOUNCEMENT_KIND: Record<AnnouncementKindKey, { label: string; tone: StatusTone; hint: string }> = {
  INFO: { label: "Notice", tone: "info", hint: "Grey. News or a tip; people can close it." },
  WARNING: { label: "Warning", tone: "warning", hint: "Amber. Something people should act on; they can close it unless you say otherwise." },
  MAINTENANCE: { label: "Maintenance", tone: "warning", hint: "Amber, and it can't be closed. Planned downtime or a known problem." },
};

export const ANNOUNCEMENT_STATUSES = ["scheduled", "live", "ended", "archived"] as const;
export type AnnouncementStatusKey = (typeof ANNOUNCEMENT_STATUSES)[number];

export const ANNOUNCEMENT_STATUS: Record<AnnouncementStatusKey, { label: string; tone: StatusTone }> = {
  scheduled: { label: "Scheduled", tone: "info" },
  live: { label: "Showing now", tone: "success" },
  ended: { label: "Ended", tone: "neutral" },
  archived: { label: "Taken down", tone: "neutral" },
};

export const ANNOUNCEMENT_FILTERS = {
  status: { kind: "enum", values: ANNOUNCEMENT_STATUSES },
  cursor: { kind: "text", max: 200 },
} satisfies Record<string, FilterSpec>;

export const PERSONAS = [
  { value: "learner", label: "Students" },
  { value: "guardian", label: "Parents" },
  { value: "staff", label: "Workspace staff" },
  { value: "admin", label: "Nexa admins" },
] as const;

export const TIERS = [
  { value: "CORE", label: "Core" },
  { value: "PLUS", label: "Plus" },
  { value: "PRO", label: "Pro" },
] as const;

export type Targets = { personas: string[]; workspaceIds: string[]; branchIds: string[]; tierKeys: string[] };

const listWords = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Who an announcement is for, in words: "Everyone", or "Students and Parents · 2 workspaces · Plus and Pro plans". */
export function audienceWords(t: Targets): string {
  const parts: string[] = [];
  if (t.personas.length) parts.push(listWords(t.personas.map((p) => PERSONAS.find((x) => x.value === p)?.label ?? p)));
  if (t.workspaceIds.length) parts.push(count(t.workspaceIds.length, "workspace", "workspaces"));
  if (t.branchIds.length) parts.push(count(t.branchIds.length, "branch", "branches"));
  if (t.tierKeys.length) parts.push(`${listWords(t.tierKeys.map((k) => TIERS.find((x) => x.value === k)?.label ?? k))} ${t.tierKeys.length === 1 ? "plan" : "plans"}`);
  return parts.length ? parts.join(" · ") : "Everyone";
}

/** Ids typed or pasted into a box: split on commas, spaces or new lines, de-duplicated. */
export function readIds(raw: string): string[] {
  return [...new Set(raw.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))];
}

/** Ids that don't look like ids, so the dialog can say which. */
export function badIds(ids: string[]): string[] {
  return ids.filter((i) => !/^[A-Za-z0-9_-]{1,64}$/.test(i));
}

/**
 * A `datetime-local` value ("2026-12-05T08:00") read as South African time,
 * as an ISO string; null when empty or not a time.
 */
export function sastToIso(local: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const d = new Date(`${local}:00+02:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** The reverse: an ISO time as a `datetime-local` value in South African time. */
export function isoToSast(iso: string | Date): string {
  const d = new Date(new Date(iso).getTime() + 2 * 3_600_000);
  return d.toISOString().slice(0, 16);
}

/** "5 Dec 08:00" in South African time, for the dialog's change list. */
export function sastWords(local: string): string {
  const iso = sastToIso(local);
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-ZA", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Johannesburg" }).format(new Date(iso));
}
