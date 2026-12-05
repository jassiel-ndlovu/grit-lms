/**
 * Announcements, pure rules (docs/revamp/contracts/admin.md 8.9).
 * scripts/check-admin-console.ts tests them.
 *
 * Targets combine with AND: persona, then workspace, then branch, then
 * plan. Within one target any match counts; an empty target matches
 * everyone.
 */

export const ANNOUNCEMENT_PERSONAS = ["learner", "guardian", "staff", "admin"] as const;
export type AnnouncementPersona = (typeof ANNOUNCEMENT_PERSONAS)[number];
export type AnnouncementStatus = "scheduled" | "live" | "ended" | "archived";

export type Targets = { personas: string[]; workspaceIds: string[]; branchIds: string[]; tierKeys: string[] };
export type Audience = { persona: string; workspaceIds: string[]; branchIds: string[]; tierKeys: string[] };

const any = (want: string[], have: string[]) => want.length === 0 || want.some((w) => have.includes(w));

export function targetMatches(t: Targets, a: Audience): boolean {
  return any(t.personas, [a.persona]) && any(t.workspaceIds, a.workspaceIds) && any(t.branchIds, a.branchIds) && any(t.tierKeys, a.tierKeys);
}

export function announcementStatus(a: { startsAt: Date; endsAt: Date; archivedAt: Date | null }, now: Date = new Date()): AnnouncementStatus {
  if (a.archivedAt) return "archived";
  if (now < a.startsAt) return "scheduled";
  if (now >= a.endsAt) return "ended";
  return "live";
}

/** A link is an https URL or a path inside the app. */
export function safeLink(url: string | null | undefined): boolean {
  if (!url) return true;
  if (url.startsWith("/") && !url.startsWith("//")) return true;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/** Why an announcement can't be saved, or null. */
export function announcementProblem(a: { startsAt: Date; endsAt: Date; linkUrl?: string | null; personas: string[] }): string | null {
  if (Number.isNaN(a.startsAt.getTime()) || Number.isNaN(a.endsAt.getTime())) return "Give a start and an end";
  if (a.endsAt <= a.startsAt) return "It must end after it starts";
  if (a.endsAt.getTime() - a.startsAt.getTime() > 366 * 86_400_000) return "At most a year long";
  if (!safeLink(a.linkUrl)) return "The link must be an https address or a path in the app";
  if (a.personas.some((p) => !(ANNOUNCEMENT_PERSONAS as readonly string[]).includes(p))) return "Unknown audience";
  return null;
}

/** MAINTENANCE can never be closed. */
export function dismissibleFor(kind: string, dismissible: boolean): boolean {
  return kind === "MAINTENANCE" ? false : dismissible;
}
