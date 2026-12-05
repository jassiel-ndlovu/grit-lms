/**
 * Admin console account and workspace queries (docs/revamp/contracts/admin.md
 * 3.1, plus adminGetWorkspace, adminSearchWorkspaces, adminPlatformKpis and
 * the audit queries from Draft 1.1). Each checks `admin.console`. Server only.
 */

import "server-only";

import type { Prisma } from "@/generated/prisma";
import { effectiveCaps } from "@/features/billing/cap-rules";
import { capBlock, meterUsed } from "@/features/billing/caps";
import { DELETION_GRACE_DAYS } from "@/features/users/deletion";
import { prisma } from "@/lib/db";

import { platformAiCostToday } from "./ai-alert";
import { requireAdmin, iso } from "./client";
import {
  accountKinds, accountStatus, AdminError, DAY_MS, decodeCursor, deletionDueAt, pageLimit, pageOf, suspensionActive,
  userConfirmToken, type AccountKind, type AccountStatus,
} from "./core";
import { DATA_REQUEST_WARN_DAYS } from "./privacy-core";
import { activeHoldsOn } from "./privacy-queries";

/* ------------------------------------------------------------------------- */
/* Search                                                                    */
/* ------------------------------------------------------------------------- */

export type UserSearch = {
  q?: string;
  kind?: AccountKind;
  legacyRole?: "STUDENT" | "TUTOR" | "ADMIN" | "PARENT";
  platformRole?: "USER" | "NEXA_ADMIN";
  workspaceId?: string;
  membershipRole?: "OWNER" | "ADMIN" | "TUTOR";
  status?: AccountStatus;
  createdFrom?: string; createdTo?: string;
  lastSignInFrom?: string; lastSignInTo?: string; neverSignedIn?: boolean;
  emailVerified?: boolean; twoFactor?: boolean;
  sort?: "created_desc" | "created_asc" | "name" | "last_sign_in_desc";
  cursor?: string; limit?: number;
};

const date = (s: string | undefined) => (s && !Number.isNaN(Date.parse(s)) ? new Date(s) : undefined);

/** The Prisma filter for a search (exported for the CSV route). */
export function userWhere(s: UserSearch, now: Date = new Date()): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [];
  const q = s.q?.trim();
  if (q) {
    and.push({ OR: [
      { id: q }, { email: { contains: q, mode: "insensitive" } }, { name: { contains: q, mode: "insensitive" } }, { username: { contains: q.toLowerCase() } },
    ] });
  }
  if (s.legacyRole) and.push({ role: s.legacyRole });
  if (s.platformRole) and.push({ platformRole: s.platformRole });
  if (s.workspaceId || s.membershipRole) {
    const m: Prisma.MembershipWhereInput = { ...(s.workspaceId ? { workspaceId: s.workspaceId } : {}), ...(s.membershipRole ? { role: s.membershipRole } : {}) };
    and.push(s.membershipRole ? { memberships: { some: m } } : { OR: [{ memberships: { some: m } }, { learners: { some: { workspaceId: s.workspaceId } } }] });
  }
  switch (s.kind) {
    case "owner": and.push({ memberships: { some: { role: "OWNER" } } }); break;
    case "staff": and.push({ memberships: { some: { role: "ADMIN" } } }); break;
    case "tutor": and.push({ memberships: { some: { role: "TUTOR" } } }); break;
    case "student": and.push({ learners: { some: {} } }); break;
    case "parent": and.push({ guardianOf: { some: { status: "ACTIVE" } } }); break;
    case "admin": and.push({ platformRole: "NEXA_ADMIN" }); break;
  }
  const suspendedNow: Prisma.UserWhereInput = { suspendedAt: { not: null }, OR: [{ suspendedUntil: null }, { suspendedUntil: { gt: now } }] };
  switch (s.status) {
    case "deleted": and.push({ deletedAt: { not: null } }); break;
    case "deletion_scheduled": and.push({ deletedAt: null, deletionRequestedAt: { not: null } }); break;
    case "suspended": and.push({ deletedAt: null, deletionRequestedAt: null, ...suspendedNow }); break;
    case "unverified": and.push({ deletedAt: null, deletionRequestedAt: null, NOT: suspendedNow, emailConfirmed: false, emailIsPlaceholder: false }); break;
    case "active": and.push({ deletedAt: null, deletionRequestedAt: null, NOT: suspendedNow, OR: [{ emailConfirmed: true }, { emailIsPlaceholder: true }] }); break;
  }
  const cf = date(s.createdFrom), ct = date(s.createdTo);
  if (cf || ct) and.push({ createdAt: { ...(cf ? { gte: cf } : {}), ...(ct ? { lte: ct } : {}) } });
  const lf = date(s.lastSignInFrom), lt = date(s.lastSignInTo);
  if (lf) and.push({ activities: { some: { action: "LOGIN", createdAt: { gte: lf, ...(lt ? { lte: lt } : {}) } } } });
  else if (lt) and.push({ activities: { some: { action: "LOGIN", createdAt: { lte: lt } } } });
  if (lt) and.push({ activities: { none: { action: "LOGIN", createdAt: { gt: lt } } } });
  if (s.neverSignedIn) and.push({ activities: { none: { action: "LOGIN" } } });
  if (s.emailVerified !== undefined) and.push({ emailConfirmed: s.emailVerified });
  if (s.twoFactor !== undefined) and.push(s.twoFactor ? { twoFactorEnabled: true } : { OR: [{ twoFactorEnabled: false }, { twoFactorEnabled: null }] });
  return and.length ? { AND: and } : {};
}

const ROW_SELECT = {
  id: true, name: true, email: true, emailIsPlaceholder: true, username: true, role: true, platformRole: true,
  emailConfirmed: true, twoFactorEnabled: true, createdAt: true, deletedAt: true, deletionRequestedAt: true,
  suspendedAt: true, suspendedUntil: true,
  memberships: { select: { role: true, workspace: { select: { id: true, name: true } } } },
  learners: { select: { workspace: { select: { id: true, name: true } } } },
  _count: { select: { guardianOf: { where: { status: "ACTIVE" } } } },
} satisfies Prisma.UserSelect;

type RowSource = Prisma.UserGetPayload<{ select: typeof ROW_SELECT }>;

async function lastSignIns(ids: string[]): Promise<Map<string, Date>> {
  if (!ids.length) return new Map();
  const rows = await prisma.activityLog.groupBy({ by: ["userId"], where: { userId: { in: ids }, action: "LOGIN" }, _max: { createdAt: true } });
  return new Map(rows.filter((r) => r._max.createdAt).map((r) => [r.userId, r._max.createdAt!]));
}

export function toUserRow(u: RowSource, lastSignIn: Date | null, now: Date = new Date()) {
  const roles = u.memberships.map((m) => m.role);
  return {
    id: u.id, name: u.name, email: u.email, emailIsPlaceholder: u.emailIsPlaceholder, username: u.username,
    legacyRole: u.role, platformRole: u.platformRole,
    kinds: accountKinds({ platformRole: u.platformRole, membershipRoles: roles, learnerCount: u.learners.length, activeGuardianOf: u._count.guardianOf }),
    status: accountStatus(u, now), emailVerified: u.emailConfirmed, twoFactorEnabled: u.twoFactorEnabled ?? false,
    createdAt: u.createdAt.toISOString(), lastSignInAt: iso(lastSignIn),
    workspaces: [
      ...u.memberships.map((m) => ({ id: m.workspace.id, name: m.workspace.name, as: "member" as const, role: m.role })),
      ...u.learners.map((l) => ({ id: l.workspace.id, name: l.workspace.name, as: "learner" as const, role: null })),
    ],
    suspendedUntil: suspensionActive(u, now) ? iso(u.suspendedUntil) : null,
    deletionDueAt: u.deletionRequestedAt && !u.deletedAt ? deletionDueAt(u.deletionRequestedAt, DELETION_GRACE_DAYS).toISOString() : null,
    confirmToken: userConfirmToken(u),
  };
}
export type UserRow = ReturnType<typeof toUserRow>;

/** Search runs on createdAt (newest first by default); name and last-sign-in sorts are offset-free within one page. */
export async function searchUsersFor(s: UserSearch, opts: { max?: number } = {}) {
  const limit = opts.max ?? pageLimit(s.limit);
  const c = decodeCursor(s.cursor);
  const asc = s.sort === "created_asc";
  const where = userWhere(s);
  const keyset: Prisma.UserWhereInput | null = c
    ? (asc
      ? { OR: [{ createdAt: { gt: c.at } }, { createdAt: c.at, id: { gt: c.id } }] }
      : { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] })
    : null;
  const rows = await prisma.user.findMany({
    where: keyset ? { AND: [where, keyset] } : where,
    orderBy: asc ? [{ createdAt: "asc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: ROW_SELECT,
  });
  const signIns = await lastSignIns(rows.map((r) => r.id));
  const page = pageOf(rows, limit, (r) => r.createdAt);
  const out = page.rows.map((r) => toUserRow(r, signIns.get(r.id) ?? null));
  if (s.sort === "name") out.sort((a, b) => a.name.localeCompare(b.name));
  if (s.sort === "last_sign_in_desc") out.sort((a, b) => (b.lastSignInAt ?? "").localeCompare(a.lastSignInAt ?? ""));
  return { rows: out, nextCursor: page.nextCursor };
}

export async function adminSearchUsers(input: UserSearch = {}) {
  await requireAdmin();
  return searchUsersFor(input);
}

/* ------------------------------------------------------------------------- */
/* The account 360                                                           */
/* ------------------------------------------------------------------------- */

const AUDIT_SELECT = {
  id: true, at: true, action: true, targetType: true, targetId: true, workspaceId: true, data: true,
  workspace: { select: { name: true } },
  actor: { select: { id: true, name: true } },
  impersonator: { select: { id: true, name: true } },
} satisfies Prisma.AuditLogSelect;

export function toAuditRow(a: Prisma.AuditLogGetPayload<{ select: typeof AUDIT_SELECT }>) {
  const data = a.data as { reason?: unknown; note?: unknown } | null;
  const reason = typeof data?.reason === "string" ? data.reason : typeof data?.note === "string" ? data.note : null;
  return {
    id: a.id, at: a.at.toISOString(), action: a.action, targetType: a.targetType, targetId: a.targetId,
    workspaceId: a.workspaceId, workspaceName: a.workspace?.name ?? null,
    actor: a.actor, impersonator: a.impersonator, reason, data: a.data,
  };
}
export type AuditRow = ReturnType<typeof toAuditRow>;

export async function getAccountFor(userId: string, now: Date = new Date()) {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      ...ROW_SELECT, image: true, roleUnconfirmed: true, mustChangePassword: true, suspendReason: true, suspendedById: true, lockedUntil: true, mergedIntoUserId: true,
      managedByWorkspace: { select: { id: true, name: true } },
    },
  });
  if (!u) throw new AdminError("NOT_FOUND", "No such account");
  const [memberships, learners, guardianships, sessions, accounts, twoFactorRows, auditRows, suspender, signIns] = await Promise.all([
    prisma.membership.findMany({
      where: { userId },
      select: {
        id: true, role: true, status: true, presetRole: true, branchIds: true, joinedAt: true,
        customRole: { select: { id: true, name: true } },
        teams: { select: { isLead: true, team: { select: { id: true, name: true } } } },
        workspace: { select: { id: true, slug: true, name: true, kind: true, billingState: true, suspendedAt: true, memberships: { where: { role: "OWNER", status: "ACTIVE" }, select: { userId: true } } } },
      },
      orderBy: { joinedAt: "asc" },
    }),
    prisma.learner.findMany({
      where: { userId },
      select: {
        id: true, status: true, isMinor: true, paymentVisible: true, workspace: { select: { id: true, name: true } },
        enrollments: { select: { id: true, courseId: true, status: true, startedAt: true, course: { select: { name: true } } }, orderBy: { startedAt: "desc" } },
      },
    }),
    prisma.guardianship.findMany({
      where: { OR: [{ guardianUserId: userId }, { studentUserId: userId }] },
      select: {
        id: true, relationship: true, status: true, createdAt: true, guardianUserId: true,
        guardian: { select: { id: true, name: true, email: true } }, student: { select: { id: true, name: true, email: true } },
      },
    }),
    prisma.session.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, createdAt: true, expiresAt: true, ipAddress: true, userAgent: true, impersonatedBy: true } }),
    prisma.account.findMany({ where: { userId }, select: { providerId: true, password: true } }),
    prisma.twoFactor.count({ where: { userId } }),
    prisma.auditLog.findMany({
      where: { OR: [{ targetId: userId }, { actorUserId: userId }, { impersonatorUserId: userId }] },
      orderBy: { at: "desc" }, take: 50, select: AUDIT_SELECT,
    }),
    u.suspendedById ? prisma.user.findUnique({ where: { id: u.suspendedById }, select: { id: true, name: true } }) : null,
    lastSignIns([userId]),
  ]);
  const impersonators = [...new Set(sessions.map((s) => s.impersonatedBy).filter((x): x is string => !!x))];
  const impNames = new Map((await prisma.user.findMany({ where: { id: { in: impersonators } }, select: { id: true, name: true } })).map((x) => [x.id, x]));
  const learnerIds = learners.map((l) => l.id);
  const [feeInvoices, payments, aiCredits, lessonCredits, owned] = await Promise.all([
    prisma.invoice.findMany({
      where: { OR: [{ studentUserId: userId }, { payerUserId: userId }] }, orderBy: { issuedAt: "desc" }, take: 100,
      select: { id: true, number: true, workspaceId: true, status: true, totalCents: true, dueAt: true, paidAt: true, studentUserId: true },
    }),
    prisma.payment.findMany({ where: { payerUserId: userId }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, reference: true, purpose: true, status: true, amountCents: true, paidAt: true, createdAt: true } }),
    prisma.aiCreditEntry.groupBy({ by: ["workspaceId", "pool"], where: { userId }, _sum: { credits: true } }),
    learnerIds.length ? prisma.lessonCredit.groupBy({ by: ["workspaceId", "learnerId"], where: { learnerId: { in: learnerIds } }, _sum: { lessons: true } }) : [],
    prisma.workspace.findMany({
      where: { memberships: { some: { userId, role: "OWNER" } } },
      select: { id: true, name: true, billingState: true, platformInvoices: { where: { status: { in: ["OPEN", "PAST_DUE"] } }, select: { totalCents: true } } },
    }),
  ]);
  const row = toUserRow(u, signIns.get(userId) ?? null, now);
  return {
    user: {
      ...row, image: u.image, roleUnconfirmed: u.roleUnconfirmed, mustChangePassword: u.mustChangePassword,
      managedByWorkspace: u.managedByWorkspace,
      suspension: suspensionActive(u, now) ? { at: u.suspendedAt!.toISOString(), until: iso(u.suspendedUntil), reason: u.suspendReason ?? "", by: suspender ?? { id: u.suspendedById ?? "", name: "Unknown" } } : null,
      deletion: u.deletionRequestedAt && !u.deletedAt ? { requestedAt: u.deletionRequestedAt.toISOString(), dueAt: deletionDueAt(u.deletionRequestedAt, DELETION_GRACE_DAYS).toISOString() } : null,
      deletedAt: iso(u.deletedAt),
      /** Sign-in is refused until then (contracts/admin.md 8.10a); null when not locked or the lock has lapsed. */
      lockedUntil: u.lockedUntil && u.lockedUntil > now ? u.lockedUntil.toISOString() : null,
      /** Set when this account was merged into another (8.15). */
      mergedIntoUserId: u.mergedIntoUserId,
    },
    memberships: memberships.map((m) => ({
      id: m.id, role: m.role, status: m.status, presetRole: m.presetRole, customRole: m.customRole, branchIds: m.branchIds, joinedAt: m.joinedAt.toISOString(),
      workspace: { id: m.workspace.id, name: m.workspace.name, kind: m.workspace.kind, billingState: m.workspace.billingState, suspended: !!m.workspace.suspendedAt, confirmToken: m.workspace.slug },
      /** This membership is the workspace's only active owner: deletion is refused until ownership moves. */
      soleOwner: m.role === "OWNER" && m.status === "ACTIVE" && m.workspace.memberships.length === 1 && m.workspace.memberships[0].userId === userId,
      teams: m.teams.map((t) => ({ id: t.team.id, name: t.team.name, isLead: t.isLead })),
    })),
    learners: learners.map((l) => ({
      id: l.id, workspace: l.workspace, status: l.status, isMinor: l.isMinor, paymentVisible: l.paymentVisible,
      enrolments: l.enrollments.map((e) => ({ id: e.id, courseId: e.courseId, courseTitle: e.course.name, status: e.status, startedAt: e.startedAt.toISOString() })),
    })),
    guardianships: guardianships.map((g) => {
      const asGuardian = g.guardianUserId === userId;
      return { id: g.id, as: asGuardian ? "guardian" as const : "student" as const, other: asGuardian ? g.student : g.guardian, relationship: g.relationship, status: g.status, createdAt: g.createdAt.toISOString() };
    }),
    sessions: sessions.map((s) => ({
      id: s.id, createdAt: s.createdAt.toISOString(), expiresAt: s.expiresAt.toISOString(), ipAddress: s.ipAddress, userAgent: s.userAgent,
      impersonatedBy: s.impersonatedBy ? (impNames.get(s.impersonatedBy) ?? { id: s.impersonatedBy, name: "Unknown" }) : null,
    })),
    security: {
      hasPassword: accounts.some((a) => a.providerId === "credential" && !!a.password),
      providers: [...new Set(accounts.map((a) => a.providerId))],
      twoFactorEnabled: u.twoFactorEnabled ?? false,
      twoFactorRows,
    },
    audit: auditRows.map(toAuditRow),
    money: {
      feeInvoices: feeInvoices.map((i) => ({ id: i.id, number: i.number, workspaceId: i.workspaceId, status: i.status, totalCents: i.totalCents, dueAt: i.dueAt.toISOString(), paidAt: iso(i.paidAt), as: i.studentUserId === userId ? "student" as const : "payer" as const })),
      payments: payments.map((p) => ({ ...p, paidAt: iso(p.paidAt), createdAt: p.createdAt.toISOString() })),
      aiCredits: aiCredits.map((a) => ({ workspaceId: a.workspaceId, pool: a.pool, balance: a._sum.credits ?? 0 })),
      lessonCredits: lessonCredits.map((l) => ({ workspaceId: l.workspaceId, learnerId: l.learnerId, balance: l._sum.lessons ?? 0 })),
      ownedWorkspaces: owned.map((w) => ({ id: w.id, name: w.name, billingState: w.billingState, openPlatformInvoiceCents: w.platformInvoices.reduce((s, i) => s + i.totalCents, 0) })),
    },
  };
}

export async function adminGetAccount(input: { userId: string }) {
  await requireAdmin();
  const [account, legalHolds] = await Promise.all([getAccountFor(input.userId), activeHoldsOn({ userId: input.userId })]);
  /** Active legal holds (contracts/admin.md 8.13): nothing about this account can be deleted while one is listed. */
  return { ...account, legalHolds };
}

/* ------------------------------------------------------------------------- */
/* Workspaces (Draft 1.1)                                                     */
/* ------------------------------------------------------------------------- */

export type WorkspaceSearch = {
  q?: string;
  kind?: "SOLO" | "ORGANISATION";
  state?: "TRIAL" | "ACTIVE" | "PAST_DUE" | "READ_ONLY" | "COMPED" | "CANCELLED";
  tier?: "CORE" | "PLUS" | "PRO";
  suspended?: boolean;
  cursor?: string; limit?: number;
};

export function workspaceWhere(s: WorkspaceSearch): Prisma.WorkspaceWhereInput {
  const q = s.q?.trim();
  return {
    ...(q ? { OR: [{ id: q }, { name: { contains: q, mode: "insensitive" } }, { slug: { contains: q.toLowerCase() } }] } : {}),
    ...(s.kind ? { kind: s.kind } : {}),
    ...(s.state ? { billingState: s.state } : {}),
    ...(s.suspended === undefined ? {} : s.suspended ? { suspendedAt: { not: null } } : { suspendedAt: null }),
    // A workspace "is on" a tier when one of its courses is overridden to it or has a service of it switched on.
    ...(s.tier ? { OR: [{ courseTierOverrides: { some: { tierKey: s.tier } } }, { courseServices: { some: { enabled: true, service: { tier: s.tier } } } }] } : {}),
  };
}

export async function searchWorkspacesFor(s: WorkspaceSearch, opts: { max?: number } = {}) {
  const limit = opts.max ?? pageLimit(s.limit);
  const c = decodeCursor(s.cursor);
  const where = workspaceWhere(s);
  const rows = await prisma.workspace.findMany({
    where: c ? { AND: [where, { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] }] } : where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: {
      id: true, slug: true, name: true, kind: true, billingState: true, suspendedAt: true, createdAt: true,
      memberships: { where: { role: "OWNER", status: "ACTIVE" }, take: 1, orderBy: { joinedAt: "asc" }, select: { user: { select: { email: true } } } },
      _count: { select: { memberships: { where: { status: "ACTIVE" } }, learners: { where: { status: "ACTIVE" } } } },
    },
  });
  const page = pageOf(rows, limit, (r) => r.createdAt);
  return {
    rows: page.rows.map((w) => ({
      id: w.id, slug: w.slug, name: w.name, kind: w.kind, state: w.billingState, suspendedAt: iso(w.suspendedAt),
      ownerEmail: w.memberships[0]?.user.email ?? null, members: w._count.memberships, students: w._count.learners,
      createdAt: w.createdAt.toISOString(), confirmToken: w.slug,
    })),
    nextCursor: page.nextCursor,
  };
}

export async function adminSearchWorkspaces(input: WorkspaceSearch = {}) {
  await requireAdmin();
  return searchWorkspacesFor(input);
}

export async function adminGetWorkspace(input: { workspaceId: string }) {
  await requireAdmin();
  const { adminGetWorkspaceBilling } = await import("@/features/admin/billing-queries");
  const { payoutAccountsFor } = await import("./money-queries");
  const workspaceId = input.workspaceId;
  const w = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: {
      id: true, slug: true, name: true, kind: true, timezone: true, billingState: true, trialEndsAt: true, teachingOffAt: true, createdAt: true,
      suspendedAt: true, suspendReason: true, suspendedById: true, hideNexaBranding: true, aiPersonalCredits: true,
      subscription: { select: { currentPeriodStart: true, legalName: true, billingAddress: true, customerVatNumber: true } },
    },
  });
  if (!w) throw new AdminError("NOT_FOUND", "No such workspace");
  const sub = w.subscription;
  const periodStart = w.subscription?.currentPeriodStart ?? new Date(Date.now() - 30 * DAY_MS);
  const [members, courses, caps, usage, credits, ledger, auditRows, suspender, billing, payouts, learnerCounts] = await Promise.all([
    prisma.membership.findMany({
      where: { workspaceId }, orderBy: { joinedAt: "asc" },
      select: { id: true, role: true, presetRole: true, status: true, user: { select: { id: true, name: true, email: true } } },
    }),
    prisma.course.findMany({ where: { workspaceId }, select: { id: true, name: true, tierOverride: { select: { tierKey: true, until: true } } } }),
    prisma.usageCap.findMany({ where: { workspaceId }, select: { meter: true, limitQuantity: true, hardStop: true, source: true, until: true } }),
    prisma.usageRecord.groupBy({ by: ["meter"], where: { workspaceId, day: { gte: periodStart } }, _sum: { quantity: true } }),
    prisma.aiCreditEntry.groupBy({ by: ["pool"], where: { workspaceId }, _sum: { credits: true } }),
    prisma.aiCreditEntry.findMany({ where: { workspaceId }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, pool: true, kind: true, credits: true, userId: true, feature: true, note: true, createdAt: true } }),
    prisma.auditLog.findMany({ where: { OR: [{ workspaceId }, { targetId: workspaceId }] }, orderBy: { at: "desc" }, take: 50, select: AUDIT_SELECT }),
    w.suspendedById ? prisma.user.findUnique({ where: { id: w.suspendedById }, select: { id: true, name: true } }) : null,
    adminGetWorkspaceBilling({ workspaceId }).catch(() => null),
    payoutAccountsFor({ workspaceId }, 200),
    prisma.enrollment.groupBy({ by: ["courseId"], where: { workspaceId, status: "ACTIVE" }, _count: { _all: true } }),
  ]);
  const tierOf = new Map((billing?.courses as Array<{ courseId: string; billedTierKey?: string; tierKey?: string }> | undefined ?? []).map((c) => [c.courseId, c.billedTierKey ?? c.tierKey ?? null]));
  const studentsOf = new Map(learnerCounts.map((l) => [l.courseId, l._count._all]));
  const used = new Map(usage.map((u) => [u.meter, u._sum.quantity ?? 0]));
  const aiSpend = caps.some((c) => c.meter === "AI_SPEND_CENTS") ? await meterUsed(prisma, workspaceId, "AI_SPEND_CENTS", periodStart) : 0;
  return {
    workspace: {
      id: w.id, slug: w.slug, name: w.name, kind: w.kind, timezone: w.timezone, billingState: w.billingState, trialEndsAt: iso(w.trialEndsAt),
      teachingOffAt: iso(w.teachingOffAt), createdAt: w.createdAt.toISOString(), hideNexaBranding: w.hideNexaBranding, aiPersonalCredits: w.aiPersonalCredits,
      suspended: w.suspendedAt ? { at: w.suspendedAt.toISOString(), reason: w.suspendReason ?? "", by: suspender ?? { id: w.suspendedById ?? "", name: "Unknown" } } : null,
      confirmToken: w.slug,
    },
    owners: members.filter((m) => m.role === "OWNER" && m.status === "ACTIVE").map((m) => m.user),
    members: members.map((m) => ({ membershipId: m.id, user: m.user, role: m.role, presetRole: m.presetRole, status: m.status })),
    courses: courses.map((c) => ({
      id: c.id, title: c.name, tier: tierOf.get(c.id) ?? null,
      override: c.tierOverride ? { tierKey: c.tierOverride.tierKey, until: iso(c.tierOverride.until) } : null,
      activeStudents: studentsOf.get(c.id) ?? 0,
    })),
    billing,
    /** The customer's details on new tax invoices (8.8a); null before it has a billing account. */
    taxDetails: sub ? { legalName: sub.legalName, address: sub.billingAddress, vatNumber: sub.customerVatNumber } : null,
    payoutAccounts: payouts.rows,
    usageCaps: caps.map((c) => ({
      meter: c.meter, limitQuantity: c.limitQuantity, hardStop: c.hardStop, source: c.source, until: iso(c.until),
      /** Whether this cap applies now (an ADMIN cap overrides the workspace's own; contracts/admin.md 8.3). */
      applies: effectiveCaps(caps, c.meter, new Date()).includes(c),
      usedThisPeriod: c.meter === "AI_SPEND_CENTS" ? aiSpend : (used.get(c.meter) ?? 0),
    })),
    aiCredits: {
      balance: Object.fromEntries(credits.map((c) => [c.pool, c._sum.credits ?? 0])) as Record<string, number>,
      ledger: ledger.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
    },
    audit: auditRows.map(toAuditRow),
    /** Active legal holds on the workspace (contracts/admin.md 8.13). */
    legalHolds: await activeHoldsOn({ workspaceId: input.workspaceId }),
  };
}

/* ------------------------------------------------------------------------- */
/* Home KPIs (Draft 1.1)                                                      */
/* ------------------------------------------------------------------------- */

export async function adminPlatformKpis(now: Date = new Date()) {
  await requireAdmin();
  const d7 = new Date(now.getTime() - 7 * DAY_MS), d30 = new Date(now.getTime() - 30 * DAY_MS), d1 = new Date(now.getTime() - DAY_MS);
  const live: Prisma.UserWhereInput = { deletedAt: null };
  const [
    owners, staff, tutors, students, parents, admins, newAccounts7d, states, suspendedWorkspaces, collected, failed, overdue,
    openSupport, enquiries, emailFails, jobFails, webhookFails, eventFails, mrrPaid,
  ] = await Promise.all([
    prisma.user.count({ where: { ...live, memberships: { some: { role: "OWNER" } } } }),
    prisma.user.count({ where: { ...live, memberships: { some: { role: "ADMIN" } } } }),
    prisma.user.count({ where: { ...live, memberships: { some: { role: "TUTOR" } } } }),
    prisma.user.count({ where: { ...live, learners: { some: {} } } }),
    prisma.user.count({ where: { ...live, guardianOf: { some: { status: "ACTIVE" } } } }),
    prisma.user.count({ where: { ...live, platformRole: "NEXA_ADMIN" } }),
    prisma.user.count({ where: { createdAt: { gte: d7 } } }),
    prisma.workspace.groupBy({ by: ["billingState"], _count: { _all: true } }),
    prisma.workspace.count({ where: { suspendedAt: { not: null } } }),
    prisma.payment.aggregate({ where: { status: { in: ["SUCCEEDED", "PARTIALLY_REFUNDED"] }, paidAt: { gte: d30 }, purpose: { not: "CARD_AUTHORISATION" } }, _sum: { amountCents: true } }),
    prisma.payment.aggregate({ where: { status: "FAILED", createdAt: { gte: d7 } }, _count: { _all: true }, _sum: { amountCents: true } }),
    prisma.platformInvoice.aggregate({ where: { status: { in: ["OPEN", "PAST_DUE"] }, dueAt: { lt: now } }, _sum: { totalCents: true } }),
    prisma.supportQuery.count({ where: { status: { not: "CLOSED" } } }),
    prisma.platformEnquiry.count({ where: { createdAt: { gte: d7 } } }),
    prisma.outboundEmail.count({ where: { status: "FAILED", createdAt: { gte: d1 } } }),
    prisma.jobRun.count({ where: { ok: false, startedAt: { gte: d1 } } }),
    prisma.webhookDelivery.count({ where: { status: "FAILED", createdAt: { gte: d1 } } }),
    prisma.paymentEvent.count({ where: { status: "FAILED", receivedAt: { gte: d1 } } }),
    prisma.platformInvoice.aggregate({ where: { status: "PAID", paidAt: { gte: d30 } }, _sum: { totalCents: true } }),
  ]);
  const [aiToday, aiCapWorkspaces] = await Promise.all([
    platformAiCostToday(now),
    prisma.usageCap.findMany({ where: { meter: "AI_SPEND_CENTS", hardStop: true }, select: { workspaceId: true }, distinct: ["workspaceId"], take: 200 }),
  ]);
  const openRequest = { status: { in: ["RECEIVED", "VERIFYING", "IN_PROGRESS"] as ("RECEIVED" | "VERIFYING" | "IN_PROGRESS")[] } };
  const [dataRequestsDueSoon, dataRequestsOverdue] = await Promise.all([
    prisma.dataRequest.count({ where: { ...openRequest, dueAt: { gte: now, lt: new Date(now.getTime() + DATA_REQUEST_WARN_DAYS * DAY_MS) } } }),
    prisma.dataRequest.count({ where: { ...openRequest, dueAt: { lt: now } } }),
  ]);
  let aiCapsReached = 0;
  for (const w of aiCapWorkspaces) if (await capBlock(prisma, w.workspaceId, "AI_SPEND_CENTS", { now })) aiCapsReached++;
  const workspacesByState = { TRIAL: 0, ACTIVE: 0, PAST_DUE: 0, READ_ONLY: 0, COMPED: 0, CANCELLED: 0 } as Record<string, number>;
  for (const s of states) workspacesByState[s.billingState] = s._count._all;
  return {
    accountsByKind: { owner: owners, staff, tutor: tutors, student: students, parent: parents, admin: admins } satisfies Record<AccountKind, number>,
    newAccounts7d,
    workspacesByState,
    suspendedWorkspaces,
    /** Paid platform invoices in the last 30 days (one period). */
    mrrCents: mrrPaid._sum.totalCents ?? 0,
    collected30dCents: collected._sum.amountCents ?? 0,
    failedPayments7d: { count: failed._count._all, cents: failed._sum.amountCents ?? 0 },
    overdueCents: overdue._sum.totalCents ?? 0,
    openSupportQueries: openSupport,
    newEnquiries7d: enquiries,
    emailFailures24h: emailFails,
    jobFailures24h: jobFails,
    webhookFailures24h: webhookFails,
    providerEventFailures24h: eventFails,
    /** AI cost so far today (Johannesburg), in micro-USD (contracts/admin.md 8.11). */
    aiCostTodayMicroUsd: aiToday.microUsd,
    /** Workspaces at their hard-stop AI spend limit now. */
    aiCapsReached,
    /** Open data requests due within 7 days, and past due (contracts/admin.md 8.12). */
    dataRequestsDueSoon,
    dataRequestsOverdue,
  };
}

/* ------------------------------------------------------------------------- */
/* Audit                                                                     */
/* ------------------------------------------------------------------------- */

export type AuditSearch = {
  action?: string; actorUserId?: string; impersonatorUserId?: string; workspaceId?: string;
  targetType?: string; targetId?: string; from?: string; to?: string; cursor?: string; limit?: number;
};

export function auditWhere(s: AuditSearch): Prisma.AuditLogWhereInput {
  const from = date(s.from), to = date(s.to);
  return {
    ...(s.action ? { action: { startsWith: s.action } } : {}),
    ...(s.actorUserId ? { actorUserId: s.actorUserId } : {}),
    ...(s.impersonatorUserId ? { impersonatorUserId: s.impersonatorUserId } : {}),
    ...(s.workspaceId ? { workspaceId: s.workspaceId } : {}),
    ...(s.targetType ? { targetType: s.targetType } : {}),
    ...(s.targetId ? { targetId: s.targetId } : {}),
    ...(from || to ? { at: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  };
}

export async function queryAuditFor(s: AuditSearch, opts: { max?: number } = {}) {
  const limit = opts.max ?? pageLimit(s.limit);
  const c = decodeCursor(s.cursor);
  const where = auditWhere(s);
  const rows = await prisma.auditLog.findMany({
    where: c ? { AND: [where, { OR: [{ at: { lt: c.at } }, { at: c.at, id: { lt: c.id } }] }] } : where,
    orderBy: [{ at: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: AUDIT_SELECT,
  });
  const page = pageOf(rows, limit, (r) => r.at);
  return { rows: page.rows.map(toAuditRow), nextCursor: page.nextCursor };
}

export async function adminQueryAudit(input: AuditSearch = {}) {
  await requireAdmin();
  return queryAuditFor(input);
}

/** Distinct audit action names, for the filter (Draft 1.1). */
export async function adminAuditActions(): Promise<string[]> {
  await requireAdmin();
  const rows = await prisma.auditLog.findMany({ distinct: ["action"], select: { action: true }, orderBy: { action: "asc" } });
  return rows.map((r) => r.action);
}

/* ------------------------------------------------------------------------- */
/* Merge plan (the merge itself is merge.ts, run through gated.ts)          */
/* ------------------------------------------------------------------------- */

/** What merging `mergeUserId` into `keepUserId` would move, and what stops it. Changes nothing. */
export async function planMergeFor(keepUserId: string, mergeUserId: string) {
  if (keepUserId === mergeUserId) throw new AdminError("INVALID", "Pick two different accounts");
  const sel = { id: true, email: true, platformRole: true, deletedAt: true } as const;
  const [keep, merge] = await Promise.all([prisma.user.findUnique({ where: { id: keepUserId }, select: sel }), prisma.user.findUnique({ where: { id: mergeUserId }, select: sel })]);
  if (!keep || !merge) throw new AdminError("NOT_FOUND", "No such account");
  const conflicts: Array<{ code: string; detail: string }> = [];
  for (const u of [keep, merge]) {
    if (u.platformRole === "NEXA_ADMIN") conflicts.push({ code: "NEXA_ADMIN", detail: `${u.email} is a Nexa admin` });
    if (u.deletedAt) conflicts.push({ code: "DELETED", detail: `${u.email} was deleted` });
  }
  const [holds, crossLinks] = await Promise.all([
    prisma.legalHold.count({ where: { userId: { in: [keepUserId, mergeUserId] }, releasedAt: null } }),
    prisma.guardianship.count({ where: { OR: [{ guardianUserId: keepUserId, studentUserId: mergeUserId }, { guardianUserId: mergeUserId, studentUserId: keepUserId }] } }),
  ]);
  if (holds) conflicts.push({ code: "LEGAL_HOLD", detail: "One of the accounts is under a legal hold" });
  if (crossLinks) conflicts.push({ code: "GUARDIAN_OF_EACH_OTHER", detail: "One account is the other's parent or child" });
  const [mk, mm, lk, lm, student, tutor, guardOf, guardBy, feeAsStudent, feeAsPayer, payments, sessions, activity, notifications, audit, chats, support, bank] = await Promise.all([
    prisma.membership.findMany({ where: { userId: keepUserId }, select: { workspaceId: true } }),
    prisma.membership.findMany({ where: { userId: mergeUserId }, select: { workspaceId: true } }),
    prisma.learner.findMany({ where: { userId: keepUserId }, select: { workspaceId: true, enrollments: { select: { courseId: true } } } }),
    prisma.learner.findMany({ where: { userId: mergeUserId }, select: { workspaceId: true, enrollments: { select: { courseId: true } } } }),
    prisma.student.findMany({ where: { userId: { in: [keepUserId, mergeUserId] } }, select: { userId: true, _count: { select: { Grade: true, TestSubmission: true, submissionEntries: true, lessonCompletions: true } } } }),
    prisma.tutor.findMany({ where: { userId: { in: [keepUserId, mergeUserId] } }, select: { userId: true } }),
    prisma.guardianship.count({ where: { guardianUserId: mergeUserId } }),
    prisma.guardianship.count({ where: { studentUserId: mergeUserId } }),
    prisma.invoice.count({ where: { studentUserId: mergeUserId } }),
    prisma.invoice.count({ where: { payerUserId: mergeUserId } }),
    prisma.payment.count({ where: { payerUserId: mergeUserId } }),
    prisma.session.count({ where: { userId: mergeUserId } }),
    prisma.activityLog.count({ where: { userId: mergeUserId } }),
    prisma.notification.count({ where: { userId: mergeUserId } }),
    prisma.auditLog.count({ where: { actorUserId: mergeUserId } }),
    prisma.studyChat.count({ where: { studentUserId: mergeUserId } }),
    prisma.supportQuery.count({ where: { requesterUserId: mergeUserId } }),
    prisma.bankQuestion.count({ where: { ownerUserId: mergeUserId } }),
  ]);
  const kw = new Set(mk.map((m) => m.workspaceId));
  for (const m of mm) if (kw.has(m.workspaceId)) conflicts.push({ code: "SAME_WORKSPACE_MEMBER", detail: `Both are members of workspace ${m.workspaceId}` });
  const lkw = new Set(lk.map((l) => l.workspaceId));
  const kc = new Set(lk.flatMap((l) => l.enrollments.map((e) => e.courseId)));
  for (const l of lm) {
    if (lkw.has(l.workspaceId)) conflicts.push({ code: "SAME_WORKSPACE_LEARNER", detail: `Both are learners in workspace ${l.workspaceId}` });
    for (const e of l.enrollments) if (kc.has(e.courseId)) conflicts.push({ code: "SAME_COURSE", detail: `Both are enrolled in course ${e.courseId}` });
  }
  const withWork = student.filter((s) => s._count.Grade + s._count.TestSubmission + s._count.submissionEntries + s._count.lessonCompletions > 0);
  if (withWork.length === 2) conflicts.push({ code: "BOTH_STUDENT_WORK", detail: "Both have a student profile with work" });
  if (tutor.length === 2) conflicts.push({ code: "BOTH_TUTOR_PROFILES", detail: "Both have a tutor profile" });
  const moves = [
    { table: "Membership", rows: mm.length },
    { table: "Learner", rows: lm.length },
    { table: "Guardianship (as guardian)", rows: guardOf },
    { table: "Guardianship (as student)", rows: guardBy },
    { table: "Student profile", rows: student.filter((s) => s.userId === mergeUserId).length },
    { table: "Tutor profile", rows: tutor.filter((t) => t.userId === mergeUserId).length },
    { table: "Invoice (student)", rows: feeAsStudent },
    { table: "Invoice (payer)", rows: feeAsPayer },
    { table: "Payment (payer)", rows: payments },
    { table: "StudyChat", rows: chats },
    { table: "SupportQuery", rows: support },
    { table: "BankQuestion", rows: bank },
    { table: "Notification", rows: notifications },
    { table: "ActivityLog", rows: activity },
    { table: "AuditLog (actor, kept as is)", rows: audit },
    { table: "Session (ended)", rows: sessions },
  ];
  return { keep: { id: keep.id, email: keep.email }, merge: { id: merge.id, email: merge.email }, moves, conflicts, canMerge: conflicts.length === 0 };
}

export async function adminPlanMerge(input: { keepUserId: string; mergeUserId: string }) {
  const admin = await requireAdmin();
  if (admin.userId === input.mergeUserId) throw new AdminError("FORBIDDEN", "You can't merge your own account away");
  return planMergeFor(input.keepUserId, input.mergeUserId);
}
