/**
 * Viewer types and pure helpers — the client-safe half of `src/lib/viewer.ts`.
 *
 * Contract: docs/revamp/contracts/viewer.md. Model and permission matrix:
 * docs/revamp/a/design/01-tenancy-roles.md, sections 2 and 3.
 *
 * Nothing here touches the database or the session, so client components
 * and check scripts can import it.
 */

import type { Prisma } from "@/generated/prisma";

import { effectiveRole, ROLE_PRESETS, type RoleScope } from "./roles";

export type { RoleScope } from "./roles";

export type PlatformRole = "USER" | "NEXA_ADMIN";
export type NexaStaffRole = "SUPPORT" | "FINANCE" | "ENGINEERING" | "SUPER_ADMIN";
export type WorkspaceKind = "ORGANISATION" | "SOLO";
export type MembershipRole = "OWNER" | "ADMIN" | "TUTOR";
export type Persona = "staff" | "learner" | "guardian" | "admin" | "none";
export type BillingState =
  | "TRIAL"
  | "ACTIVE"
  | "PAST_DUE"
  | "READ_ONLY"
  | "COMPED"
  | "CANCELLED";

export const PERMISSIONS = [
  "workspace.settings",
  "workspace.branding",
  "workspace.delete",
  "members.invite",
  "members.role",
  "teams.manage",
  "courses.create",
  "courses.edit",
  "courses.services",
  "learners.invite",
  "learners.paymentVisibility",
  "guardians.link",
  "messages.announce",
  "messages.direct",
  "content.view",
  "grades.view",
  "billing.view",
  "billing.manage",
  "fees.manage",
  "fees.markOffsite",
  "fees.pay",
  "payouts.connect",
  "admin.console",
  "admin.impersonate",
  "admin.override",
  // Nexa staff roles (contracts/admin.md 8.1): what each kind of Nexa admin may change.
  "admin.accounts",
  "admin.security",
  "admin.money",
  "admin.refund",
  "admin.pricing",
  "admin.ops",
  "admin.delete",
  "admin.merge",
  "admin.staff",
  "admin.approve",
  // Organisation roles (#216): gate the dashboards and tools that come next.
  "reports.view",
  "timesheets.manage",
  "enquiries.manage",
  "cover.manage",
  "ai.credits.allocate",
  "staff.reviews",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export type WorkspaceSummary = {
  id: string;
  slug: string;
  name: string;
  kind: WorkspaceKind;
  logoUrl: string | null;
  as: "staff" | "learner";
  role: MembershipRole | null;
};

export type ViewerWorkspace = {
  id: string;
  slug: string;
  name: string;
  kind: WorkspaceKind;
  timezone: string;
  logoUrl: string | null;
  accentColor: string | null;
  billingState: BillingState;
  trialEndsAt: string | null;
  readOnly: boolean;
  /** Paused by Nexa (contracts/admin.md 3.3). Also makes readOnly true. B shows its own banner. */
  suspended: boolean;
  /**
   * False once an organisation has switched teaching off (#206): its owners
   * and admins only run the organisation, there is no tutor mode, and they
   * aren't listed as tutors. Only a Nexa admin switches it back on. Always
   * true for a solo workspace.
   */
  teaches: boolean;
  /** The default meeting service for new sessions (#211). */
  meetingProvider: MeetingProvider;
};

/** Colour themes (#206). CALM, the mostly grey theme, is the default. */
export const UI_THEMES = ["CALM", "BRIGHT", "OCEAN", "SUNSET", "CONTRAST"] as const;
export type UiTheme = (typeof UI_THEMES)[number];

/** Accessibility settings that follow the user across devices (#216). */
export const TEXT_SIZES = ["DEFAULT", "LARGE", "LARGER"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const READING_FONTS = ["DEFAULT", "DYSLEXIA"] as const;
export type ReadingFont = (typeof READING_FONTS)[number];

/** The meeting service a workspace's session form suggests (#211). */
export const MEETING_PROVIDERS = ["GOOGLE_MEET", "ZOOM", "TEAMS", "OTHER"] as const;
export type MeetingProvider = (typeof MEETING_PROVIDERS)[number];

export type Viewer = {
  user: {
    id: string;
    name: string;
    email: string;
    imageUrl: string | null;
    platformRole: PlatformRole;
    /** Null unless platformRole is NEXA_ADMIN; there, null is treated as SUPER_ADMIN. */
    nexaStaffRole: NexaStaffRole | null;
    emailVerified: boolean;
    twoFactorEnabled: boolean;
    /** False for a self sign-up that hasn't chosen tutor, student or parent yet: send them to /dashboard/welcome. */
    roleConfirmed: boolean;
    /** True while a tutor-issued sign-in code is still the password: send them to set their own (setOwnPassword). */
    mustChangePassword: boolean;
    /** Owners and Nexa admins must use two-factor sign-in (design 02, section 7): true until they set it up. */
    twoFactorRequired: boolean;
    /** The colour theme picked in settings (#206). */
    theme: UiTheme;
    /** Accessibility (#216). */
    textSize: TextSize;
    readingFont: ReadingFont;
  };
  workspaces: WorkspaceSummary[];
  workspace: ViewerWorkspace | null;
  persona: Persona;
  /**
   * For an owner or admin of an organisation who also teaches (#192):
   * "organisation" (the whole organisation, full grants) or "tutor" (their
   * own teaching, with a tutor's scoped grants). Null for everyone else.
   */
  mode: ViewerMode | null;
  membership: {
    id: string;
    /** The base role, for code that still checks it. Permissions come from `roleKey`. */
    role: MembershipRole;
    teamIds: string[];
    leadTeamIds: string[];
    /** The effective role (#216): a preset key ("BRANCH_MANAGER") or "custom:<id>". */
    roleKey?: string;
    roleName?: string;
    /** Where scoped permissions apply: everything, chosen branches, or own courses. */
    scope?: RoleScope;
    /** For BRANCHES: the branches, and the teams in them. */
    branchIds?: string[];
    branchTeamIds?: string[];
  } | null;
  learner: { id: string; isMinor: boolean; paymentVisible: boolean } | null;
  children: Array<{
    userId: string;
    name: string;
    imageUrl: string | null;
    workspaces: Array<{ id: string; name: string }>;
  }>;
  permissions: Permission[];
  impersonatedBy: { userId: string; name: string; endsAt: string } | null;
};

/* ------------------------------------------------------------------------- */
/* Permission matrix (design 01, section 3)                                  */
/* ------------------------------------------------------------------------- */

/**
 * Workspace-level grants. A "◐" cell in the design (own team, course or
 * child only) is granted here and narrowed by `canIn()` with a scope.
 */
const STAFF: Record<MembershipRole, readonly Permission[]> = {
  OWNER: ROLE_PRESETS.OWNER.permissions,
  ADMIN: ROLE_PRESETS.ADMIN.permissions,
  TUTOR: ROLE_PRESETS.TUTOR.permissions,
};

const LEARNER: readonly Permission[] = ["content.view", "grades.view", "messages.direct"];
const GUARDIAN: readonly Permission[] = [
  "guardians.link", "content.view", "grades.view", "messages.direct", "fees.pay",
];
const NEXA_ADMIN: readonly Permission[] = [
  "workspace.settings", "workspace.branding", "workspace.delete",
  "members.invite", "members.role", "teams.manage", "courses.services",
  "guardians.link", "content.view", "grades.view",
  "billing.view", "billing.manage", "fees.manage", "fees.markOffsite",
];

/**
 * The admin permissions of each Nexa staff role (contracts/admin.md 8.1).
 * A Nexa admin with no staff role is a SUPER_ADMIN, so the admins from
 * before the roles keep everything.
 */
export const NEXA_STAFF_PERMISSIONS: Record<NexaStaffRole, readonly Permission[]> = {
  SUPPORT: ["admin.console", "admin.accounts", "admin.security", "admin.impersonate", "admin.approve"],
  FINANCE: ["admin.console", "admin.money", "admin.refund", "admin.pricing", "admin.approve"],
  ENGINEERING: ["admin.console", "admin.impersonate", "admin.ops", "admin.approve"],
  SUPER_ADMIN: [
    "admin.console", "admin.impersonate", "admin.override", "admin.accounts", "admin.security", "admin.money", "admin.refund",
    "admin.pricing", "admin.ops", "admin.delete", "admin.merge", "admin.staff", "admin.approve",
  ],
};

/** What staff keep in a read-only workspace: viewing, paying Nexa, collecting fees, and closing or exporting. */
/** What staff can still change in a read-only workspace: billing, fees, payouts and workspace settings. Everything else is refused on the server (#189, #223). */
export const READ_ONLY_STAFF_KEEPS: ReadonlySet<Permission> = new Set([
  "content.view", "grades.view", "billing.view", "billing.manage", "fees.manage", "fees.markOffsite", "payouts.connect", "workspace.settings", "workspace.delete",
]);

/** Permissions that are only ever "own" (◐) for this role and need a scope. */
export const SCOPED_FOR_TUTOR: ReadonlySet<Permission> = new Set([
  "courses.edit", "courses.services", "learners.invite",
  "learners.paymentVisibility", "guardians.link", "messages.announce",
  "messages.direct", "content.view", "grades.view", "fees.manage",
  "fees.markOffsite",
]);

export function permissionsFor(input: {
  persona: Persona;
  membershipRole: MembershipRole | null;
  /** The effective role's permissions (#216); the base role's when absent. */
  rolePermissions?: readonly Permission[];
  workspaceKind: WorkspaceKind | null;
  learnerPaymentVisible: boolean;
  hasActiveGuardian: boolean;
  /** For the admin persona: the Nexa staff role (null: SUPER_ADMIN). */
  nexaStaffRole?: NexaStaffRole | null;
}): Permission[] {
  const out = new Set<Permission>();
  switch (input.persona) {
    case "staff": {
      const role = input.membershipRole ?? "TUTOR";
      (input.rolePermissions ?? STAFF[role]).forEach((p) => out.add(p));
      // A solo owner connects their own payouts; in an organisation only the
      // owner does (or each tutor, in PER_TUTOR payout mode — design 04).
      if (role === "TUTOR" && input.workspaceKind === "SOLO") out.add("payouts.connect");
      break;
    }
    case "learner":
      LEARNER.forEach((p) => out.add(p));
      if (input.learnerPaymentVisible && !input.hasActiveGuardian) out.add("fees.pay");
      break;
    case "guardian":
      GUARDIAN.forEach((p) => out.add(p));
      break;
    case "admin":
      NEXA_ADMIN.forEach((p) => out.add(p));
      NEXA_STAFF_PERMISSIONS[input.nexaStaffRole ?? "SUPER_ADMIN"].forEach((p) => out.add(p));
      break;
    case "none":
      break;
  }
  return PERMISSIONS.filter((p) => out.has(p));
}

/** Where a staff viewer's scoped permissions apply (#216). Tutor mode is always own courses. */
export function staffScope(viewer: Viewer): RoleScope {
  if (viewer.mode === "tutor") return "OWN_COURSES";
  return viewer.membership?.scope ?? (viewer.membership?.role === "TUTOR" ? "OWN_COURSES" : "WORKSPACE");
}

/**
 * The courses a scoped staff viewer may act on, as a Prisma filter: those
 * they own or teach, plus, for a branch role, every course whose team is in
 * one of their branches. Null when the viewer's scope is the whole
 * workspace (#216). Use it wherever a list is narrowed for tutors.
 */
export function scopedCourseWhere(scope: { membershipId: string; branchIds?: string[] | null }): Prisma.CourseWhereInput {
  const own: Prisma.CourseWhereInput[] = [{ ownerMembershipId: scope.membershipId }, { staff: { some: { membershipId: scope.membershipId } } }];
  if (scope.branchIds?.length) own.push({ team: { branchId: { in: scope.branchIds } } });
  return { OR: own };
}

/**
 * The courses an actor below WORKSPACE scope may act on (#243): null for the
 * whole workspace. For callers that hold a role actor rather than a viewer
 * (workspaces/roles.ts).
 */
export function actorCourseWhere(actor: { scope: RoleScope; membershipId: string; branchIds: string[] }): Prisma.CourseWhereInput | null {
  if (actor.scope === "WORKSPACE") return null;
  return scopedCourseWhere({ membershipId: actor.membershipId, branchIds: actor.scope === "BRANCHES" ? actor.branchIds : [] });
}

/** The courses whose calendar a staff viewer sees (#243): their role scope for `content.view`; null for the whole workspace. */
export function calendarCourseWhere(viewer: Viewer): Prisma.CourseWhereInput | null {
  const scope = courseScopeOf(viewer, "content.view");
  return scope ? scopedCourseWhere(scope) : null;
}

/** True when the viewer sees the whole organisation's payout recoveries; otherwise only their own payout account's (#243). */
export function seesAllPayoutRecoveries(viewer: Viewer): boolean {
  return !needsScope(viewer, "fees.manage");
}

/** The scope a viewer's course lists use for `permission`: null for the whole workspace. */
export function courseScopeOf(viewer: Viewer, permission: Permission): { membershipId: string; branchIds: string[] } | null {
  if (!needsScope(viewer, permission) || !viewer.membership) return null;
  return { membershipId: viewer.membership.id, branchIds: staffScope(viewer) === "BRANCHES" ? (viewer.membership.branchIds ?? []) : [] };
}

/** Workspace-level check. UI hint only; server actions check again. */
export function can(viewer: Viewer, permission: Permission): boolean {
  return viewer.permissions.includes(permission);
}

/** True when a workspace-level grant still needs a resource scope check. */
export function needsScope(viewer: Viewer, permission: Permission): boolean {
  if (viewer.persona === "admin") return false;
  if (viewer.persona === "staff") {
    return staffScope(viewer) !== "WORKSPACE" && SCOPED_FOR_TUTOR.has(permission);
  }
  // Learners and guardians only ever act on their own courses or children.
  return viewer.persona === "learner" || viewer.persona === "guardian";
}

/* ------------------------------------------------------------------------- */
/* Phase 0 bridge                                                            */
/* ------------------------------------------------------------------------- */

/**
 * Until Phase 1 creates real workspaces, everyone belongs to the one
 * organisation that the Phase 1 migration will create (design 01, section 8),
 * with billing comped. The id is fixed so cookies and links stay valid; the
 * migration creates the real row with this id.
 */
export const LEGACY_WORKSPACE: ViewerWorkspace = {
  id: "ws_nexa_legacy",
  slug: "nexa",
  name: "Nexa",
  kind: "ORGANISATION",
  timezone: "Africa/Johannesburg",
  logoUrl: null,
  accentColor: null,
  billingState: "COMPED",
  trialEndsAt: null,
  readOnly: false,
  suspended: false,
  teaches: true,
  meetingProvider: "GOOGLE_MEET",
};

export type LegacyRole = "STUDENT" | "TUTOR" | "ADMIN" | "PARENT";

/** Builds a Viewer from today's single-role model. Pure, so it can be tested. */
export function buildLegacyViewer(input: {
  user: {
    id: string;
    name: string;
    email: string;
    role: LegacyRole;
    emailVerified: boolean;
    imageUrl: string | null;
  };
  /** Tutor.id when role is TUTOR, Student.id when STUDENT. */
  profileId: string | null;
  theme?: UiTheme;
  textSize?: TextSize;
  readingFont?: ReadingFont;
}): Viewer {
  const { user, profileId } = input;
  const ws = LEGACY_WORKSPACE;
  const summary = (as: "staff" | "learner", role: MembershipRole | null): WorkspaceSummary => ({
    id: ws.id, slug: ws.slug, name: ws.name, kind: ws.kind, logoUrl: ws.logoUrl, as, role,
  });

  let persona: Persona = "none";
  let workspace: ViewerWorkspace | null = null;
  let workspaces: WorkspaceSummary[] = [];
  let membership: Viewer["membership"] = null;
  let learner: Viewer["learner"] = null;

  if (user.role === "TUTOR") {
    persona = "staff";
    workspace = ws;
    workspaces = [summary("staff", "TUTOR")];
    membership = { id: `legacy_${profileId ?? user.id}`, role: "TUTOR", teamIds: [], leadTeamIds: [], roleKey: "TUTOR", roleName: "Tutor", scope: "OWN_COURSES", branchIds: [], branchTeamIds: [] };
  } else if (user.role === "STUDENT") {
    persona = "learner";
    workspace = ws;
    workspaces = [summary("learner", null)];
    // Today's learners are school pupils; tutors change this in Phase 1.
    learner = { id: profileId ?? user.id, isMinor: true, paymentVisible: false };
  } else if (user.role === "PARENT") {
    persona = "guardian"; // no guardianship links exist before Phase 1
  } else if (user.role === "ADMIN") {
    persona = "admin";
  }

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      imageUrl: user.imageUrl,
      platformRole: user.role === "ADMIN" ? "NEXA_ADMIN" : "USER",
      nexaStaffRole: null,
      emailVerified: user.emailVerified,
      twoFactorEnabled: false,
      roleConfirmed: true,
      mustChangePassword: false,
      twoFactorRequired: false,
      theme: input.theme ?? "CALM",
      textSize: input.textSize ?? "DEFAULT",
      readingFont: input.readingFont ?? "DEFAULT",
    },
    workspaces,
    workspace,
    persona,
    mode: null,
    membership,
    learner,
    children: [],
    permissions: permissionsFor({
      persona,
      membershipRole: membership?.role ?? null,
      workspaceKind: workspace?.kind ?? null,
      learnerPaymentVisible: learner?.paymentVisible ?? false,
      hasActiveGuardian: false,
    }),
    impersonatedBy: null,
  };
}

/* ------------------------------------------------------------------------- */
/* Phase 1: from the tenancy tables                                          */
/* ------------------------------------------------------------------------- */

export type TenancyWorkspaceRow = {
  id: string;
  slug: string;
  name: string;
  kind: WorkspaceKind;
  timezone: string;
  logoUrl: string | null;
  accentColor: string | null;
  billingState: BillingState;
  trialEndsAt: Date | null;
  teachingOffAt?: Date | null;
  meetingProvider?: MeetingProvider;
  /** Set while Nexa has paused the workspace (contracts/admin.md 3.3). */
  suspendedAt?: Date | null;
};

export type TenancyInput = {
  user: {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    platformRole: PlatformRole;
    nexaStaffRole?: NexaStaffRole | null;
    imageUrl: string | null;
    /** False until a self sign-up chooses a role. Defaults to true. */
    roleConfirmed?: boolean;
    mustChangePassword?: boolean;
    twoFactorEnabled?: boolean;
    theme?: UiTheme;
    textSize?: TextSize;
    readingFont?: ReadingFont;
  };
  memberships: Array<{
    id: string;
    role: MembershipRole;
    workspace: TenancyWorkspaceRow;
    teams: Array<{ teamId: string; isLead: boolean }>;
    /** Whether this membership teaches any course (CourseStaff rows). */
    teaches?: boolean;
    /** Roles as permission sets (#216). Absent: the base role's preset. */
    presetRole?: string | null;
    customRole?: { id: string; name: string; permissions: string[]; scope: RoleScope } | null;
    branchIds?: string[];
    /** Teams in those branches (the viewer loads them). */
    branchTeamIds?: string[];
  }>;
  learners: Array<{
    id: string;
    isMinor: boolean;
    paymentVisible: boolean;
    workspace: TenancyWorkspaceRow;
  }>;
  /** ACTIVE guardianships where this user is the guardian. */
  children: Viewer["children"];
  /** True when someone holds an ACTIVE guardianship over this user. */
  hasActiveGuardian: boolean;
  /** The `nexa_ws` cookie, if any. Ignored unless the user belongs there. */
  activeWorkspaceId: string | null;
  /** The `nexa_mode` cookie, if any. Ignored unless the mode applies. */
  mode?: ViewerMode | null;
};

export type ViewerMode = "organisation" | "tutor";

function toViewerWorkspace(w: TenancyWorkspaceRow): ViewerWorkspace {
  return {
    id: w.id,
    slug: w.slug,
    name: w.name,
    kind: w.kind,
    timezone: w.timezone,
    logoUrl: w.logoUrl,
    accentColor: w.accentColor,
    billingState: w.billingState,
    trialEndsAt: w.trialEndsAt ? w.trialEndsAt.toISOString() : null,
    readOnly: w.billingState === "READ_ONLY" || w.billingState === "CANCELLED" || !!w.suspendedAt,
    suspended: !!w.suspendedAt,
    teaches: w.kind === "SOLO" || !w.teachingOffAt,
    meetingProvider: w.meetingProvider ?? "GOOGLE_MEET",
  };
}

/** Builds a Viewer from the tenancy rows (design 01, section 5). Pure. */
export function buildTenancyViewer(input: TenancyInput): Viewer {
  const { user, memberships, learners } = input;

  // The switcher lists each workspace once; staff wins over learner.
  const summaries = new Map<string, WorkspaceSummary>();
  for (const m of memberships) {
    const w = m.workspace;
    summaries.set(w.id, { id: w.id, slug: w.slug, name: w.name, kind: w.kind, logoUrl: w.logoUrl, as: "staff", role: m.role });
  }
  for (const l of learners) {
    const w = l.workspace;
    if (!summaries.has(w.id)) {
      summaries.set(w.id, { id: w.id, slug: w.slug, name: w.name, kind: w.kind, logoUrl: w.logoUrl, as: "learner", role: null });
    }
  }
  const workspaces = [...summaries.values()];

  const activeId =
    (input.activeWorkspaceId && summaries.has(input.activeWorkspaceId) ? input.activeWorkspaceId : null) ??
    memberships[0]?.workspace.id ??
    learners[0]?.workspace.id ??
    null;

  const m = activeId ? memberships.find((x) => x.workspace.id === activeId) : undefined;
  const l = activeId && !m ? learners.find((x) => x.workspace.id === activeId) : undefined;

  let persona: Persona = "none";
  if (m) persona = "staff";
  else if (l) persona = "learner";
  else if (input.children.length > 0) persona = "guardian";
  else if (user.platformRole === "NEXA_ADMIN") persona = "admin";

  const workspaceRow = m?.workspace ?? l?.workspace ?? null;
  const workspace = workspaceRow ? toViewerWorkspace(workspaceRow) : null;

  // Organisation or tutor mode (#192): only for an owner or admin of an
  // organisation who also teaches. Tutor mode uses a tutor's grants. None
  // once the organisation has switched teaching off (#206).
  const mode: ViewerMode | null =
    persona === "staff" && m && (m.role === "OWNER" || m.role === "ADMIN") && m.workspace.kind === "ORGANISATION" && m.teaches && !m.workspace.teachingOffAt
      ? (input.mode === "tutor" ? "tutor" : "organisation")
      : null;

  // The effective role (#216): an organisation's own role, a preset, or the
  // base role's preset. Tutor mode always uses a tutor's grants.
  const eff = m ? effectiveRole(m) : null;
  const perms = new Set(
    permissionsFor({
      persona,
      membershipRole: mode === "tutor" ? "TUTOR" : (m?.role ?? null),
      rolePermissions: mode === "tutor" || !eff ? undefined : eff.permissions,
      workspaceKind: workspace?.kind ?? null,
      learnerPaymentVisible: l ? l.paymentVisible && !l.isMinor : false,
      hasActiveGuardian: input.hasActiveGuardian,
      nexaStaffRole: user.nexaStaffRole ?? null,
    }),
  );
  // A read-only workspace (trial ended unpaid, renewal unpaid 14 days, or
  // cancelled) keeps every permission, so staff still see their pages
  // (#223). Writes are refused on the server instead: the tutor, staff and
  // writable action clients and the API write routes check readOnly
  // (#189). Only READ_ONLY_STAFF_KEEPS still work. Learners and guardians
  // are never blocked.
  // A Nexa admin who also teaches keeps the console in every context.
  if (user.platformRole === "NEXA_ADMIN" && persona !== "admin") {
    permissionsFor({ persona: "admin", membershipRole: null, workspaceKind: null, learnerPaymentVisible: false, hasActiveGuardian: false, nexaStaffRole: user.nexaStaffRole ?? null })
      .forEach((p) => perms.add(p));
  }

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      imageUrl: user.imageUrl,
      platformRole: user.platformRole,
      nexaStaffRole: user.platformRole === "NEXA_ADMIN" ? (user.nexaStaffRole ?? null) : null,
      emailVerified: user.emailVerified,
      twoFactorEnabled: user.twoFactorEnabled ?? false,
      roleConfirmed: user.roleConfirmed ?? true,
      mustChangePassword: user.mustChangePassword ?? false,
      twoFactorRequired: !(user.twoFactorEnabled ?? false) && (user.platformRole === "NEXA_ADMIN" || input.memberships.some((x) => x.role === "OWNER")),
      theme: user.theme ?? "CALM",
      textSize: user.textSize ?? "DEFAULT",
      readingFont: user.readingFont ?? "DEFAULT",
    },
    workspaces,
    workspace,
    persona,
    mode,
    membership: m
      ? {
          id: m.id,
          role: m.role,
          teamIds: m.teams.map((t) => t.teamId),
          leadTeamIds: m.teams.filter((t) => t.isLead).map((t) => t.teamId),
          roleKey: eff!.key,
          roleName: eff!.name,
          scope: eff!.scope,
          branchIds: eff!.scope === "BRANCHES" ? (m.branchIds ?? []) : [],
          branchTeamIds: eff!.scope === "BRANCHES" ? (m.branchTeamIds ?? []) : [],
        }
      : null,
    learner: l ? { id: l.id, isMinor: l.isMinor, paymentVisible: l.paymentVisible && !l.isMinor } : null,
    children: input.children,
    permissions: PERMISSIONS.filter((p) => perms.has(p)),
    impersonatedBy: null,
  };
}

/** True when the user has any tenancy row, so the Phase 0 bridge is not needed. */
export function hasTenancy(input: Pick<TenancyInput, "memberships" | "learners" | "children" | "user">): boolean {
  return (
    input.memberships.length > 0 ||
    input.learners.length > 0 ||
    input.children.length > 0 ||
    input.user.platformRole === "NEXA_ADMIN"
  );
}
