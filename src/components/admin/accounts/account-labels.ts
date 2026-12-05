/**
 * Words, tones and URL filters for the admin accounts screens
 * (contracts/admin.md section 3). Pure (scripts/check-admin-ui.ts).
 */

import type { StatusTone } from "@/components/shell/status-chip";

import type { FilterSpec } from "../url-state";

export const ACCOUNT_KINDS = ["student", "parent", "tutor", "staff", "owner", "admin"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];
export const KIND_LABEL: Record<AccountKind, string> = {
  student: "Student",
  parent: "Parent",
  tutor: "Tutor",
  staff: "Organisation admin",
  owner: "Owner",
  admin: "Nexa admin",
};

export const ACCOUNT_STATUSES = ["active", "suspended", "deletion_scheduled", "deleted", "unverified"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
export const STATUS_LABEL: Record<AccountStatus, string> = {
  active: "Active",
  suspended: "Suspended",
  deletion_scheduled: "Deletion scheduled",
  deleted: "Deleted",
  unverified: "Email not verified",
};
export const STATUS_TONE: Record<AccountStatus, StatusTone> = {
  active: "success",
  suspended: "danger",
  deletion_scheduled: "warning",
  deleted: "neutral",
  unverified: "info",
};

export const MEMBERSHIP_ROLES = ["OWNER", "ADMIN", "TUTOR"] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];
export const MEMBERSHIP_ROLE_LABEL: Record<MembershipRole, string> = { OWNER: "Owner", ADMIN: "Admin", TUTOR: "Tutor" };

export const LEGACY_ROLES = ["STUDENT", "TUTOR", "ADMIN", "PARENT"] as const;
export const PLATFORM_ROLES = ["USER", "NEXA_ADMIN"] as const;

export const ACCOUNT_SORTS = ["created_desc", "created_asc", "name", "last_sign_in_desc"] as const;
export const SORT_LABEL: Record<(typeof ACCOUNT_SORTS)[number], string> = {
  created_desc: "Newest first",
  created_asc: "Oldest first",
  name: "Name",
  last_sign_in_desc: "Last signed in",
};

const YES_NO = ["yes", "no"] as const;

/** The accounts list's filters, as they appear in the URL. */
export const ACCOUNT_FILTERS = {
  q: { kind: "text", max: 120 },
  kind: { kind: "enum", values: ACCOUNT_KINDS },
  status: { kind: "enum", values: ACCOUNT_STATUSES },
  platformRole: { kind: "enum", values: PLATFORM_ROLES },
  legacyRole: { kind: "enum", values: LEGACY_ROLES },
  membershipRole: { kind: "enum", values: MEMBERSHIP_ROLES },
  workspaceId: { kind: "id" },
  createdFrom: { kind: "date" },
  createdTo: { kind: "date" },
  lastSignInFrom: { kind: "date" },
  lastSignInTo: { kind: "date" },
  neverSignedIn: { kind: "enum", values: YES_NO },
  emailVerified: { kind: "enum", values: YES_NO },
  twoFactor: { kind: "enum", values: YES_NO },
  sort: { kind: "enum", values: ACCOUNT_SORTS },
  cursor: { kind: "text", max: 200 },
} satisfies Record<string, FilterSpec>;

type Raw = Record<keyof typeof ACCOUNT_FILTERS, string | undefined>;

const yesNo = (v: string | undefined) => (v === "yes" ? true : v === "no" ? false : undefined);

/** URL filters → adminSearchUsers input (admin.md 3.1). */
export function accountQueryInput(f: Raw, limit = 50) {
  return {
    q: f.q,
    kind: f.kind as AccountKind | undefined,
    status: f.status as AccountStatus | undefined,
    platformRole: f.platformRole as (typeof PLATFORM_ROLES)[number] | undefined,
    legacyRole: f.legacyRole as (typeof LEGACY_ROLES)[number] | undefined,
    membershipRole: f.membershipRole as MembershipRole | undefined,
    workspaceId: f.workspaceId,
    createdFrom: f.createdFrom,
    createdTo: f.createdTo,
    lastSignInFrom: f.lastSignInFrom,
    lastSignInTo: f.lastSignInTo,
    neverSignedIn: yesNo(f.neverSignedIn),
    emailVerified: yesNo(f.emailVerified),
    twoFactor: yesNo(f.twoFactor),
    sort: f.sort as (typeof ACCOUNT_SORTS)[number] | undefined,
    cursor: f.cursor,
    limit,
  };
}

/** The filters as query params for A's CSV route (`cursor` left out: the export takes every row). */
export function exportHref(kind: string, f: Record<string, string | undefined>): string {
  const p = new URLSearchParams();
  for (const k of Object.keys(f).sort()) {
    const v = f[k];
    if (k !== "cursor" && v) p.set(k, k === "neverSignedIn" || k === "emailVerified" || k === "twoFactor" ? String(v === "yes") : v);
  }
  const s = p.toString();
  return `/api/admin/export/${kind}${s ? `?${s}` : ""}`;
}

/** "3 Dec 2026" days until a date, for "Deletes in 9 days". */
export function daysUntil(iso: string, now: number): number {
  return Math.ceil((new Date(iso).getTime() - now) / 86_400_000);
}
