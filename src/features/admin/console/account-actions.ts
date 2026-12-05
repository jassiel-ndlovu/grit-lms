"use server";

/**
 * Admin console account actions (docs/revamp/contracts/admin.md 3.2 to
 * 3.5). Each takes a reason, writes one AuditLog row and returns its id as
 * `auditId`. Destructive ones need admin.override and a confirm token.
 */

import { createHash, randomBytes } from "node:crypto";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requestPasswordReset } from "@/features/auth/password-reset";
import { createStaffInvitesFor } from "@/features/auth/invites";
import { createImportFor } from "@/features/imports/engine";
import { createStudentAccountFor, setCode } from "@/features/users/accounts";
import { accountDeletionsEnabled, anonymiseAccount, cancelDeletionFor, requestAccountDeletionFor, soleOwnerOf } from "@/features/users/deletion";
import { createWorkspaceFor } from "@/features/workspaces/onboarding";
import { prisma } from "@/lib/db";
import { enqueueEmail, sealForQueue, sendQueuedNow } from "@/lib/email/queue";
import { ROLE_PRESETS } from "@/lib/roles";

import { audit, confirm, destructiveClient, id, isoDate, priorResult, reason, requestId, targetUser, TX, writeClient, type Admin } from "./client";
import { AdminError, assertConfirm, legacyRoleFromTenancy, suspensionActive, userConfirmToken } from "./core";

const email = z.string().trim().toLowerCase().email().max(254);
const name = z.string().trim().min(2).max(120);
const role = z.enum(["OWNER", "ADMIN", "TUTOR"]);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function done<T>(r: T): T {
  revalidatePath("/dashboard/admin", "layout");
  return r;
}

async function emailFree(addr: string, exceptUserId?: string) {
  const taken = await prisma.user.findFirst({ where: { email: { equals: addr, mode: "insensitive" }, ...(exceptUserId ? { id: { not: exceptUserId } } : {}) }, select: { id: true } });
  if (taken) throw new AdminError("CONFLICT", "An account with that email already exists");
}

async function workspaceExists(workspaceId: string) {
  const w = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, slug: true, name: true } });
  if (!w) throw new AdminError("NOT_FOUND", "No such workspace");
  return w;
}

/* ------------------------------------------------------------------------- */
/* 3.2 Creating accounts and workspaces                                      */
/* ------------------------------------------------------------------------- */

export const adminCreateAccount = writeClient
  .schema(z.object({
    kind: z.enum(["student", "parent", "tutor", "staff", "owner", "admin"]),
    name,
    email: email.optional(),
    username: z.string().trim().toLowerCase().min(3).max(30).optional(),
    workspaceId: id.optional(),
    isMinor: z.boolean().optional(),
    sendInvite: z.boolean().optional(),
    confirm: confirm.optional(),
    reason,
    requestId,
  }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const ACTION = "admin.user.create";
    type Result = { userId: string | null; signInCode: string | null; inviteSent: boolean };
    const prior = await priorResult<Result>(ACTION, p.requestId);
    if (prior) return { ...prior, auditId: null };
    const now = new Date();

    if (p.kind === "student") {
      if (!p.workspaceId) throw new AdminError("INVALID", "A student needs a workspace");
      await workspaceExists(p.workspaceId);
      const r = await createStudentAccountFor(admin.userId, p.workspaceId, { fullName: p.name, email: p.email ?? null, username: p.username, isMinor: p.isMinor ?? true, courseIds: [], consentAttested: true }, now);
      const result: Result = { userId: r.userId, signInCode: null, inviteSent: false };
      const auditId = await prisma.$transaction((tx) => audit(tx, admin, { workspaceId: p.workspaceId, action: ACTION, targetType: "User", targetId: r.userId, reason: p.reason, requestId: p.requestId, extra: { kind: p.kind, consentAttestedBy: "nexa-admin" }, result }));
      return done({ ...result, signInCode: r.code, auditId });
    }

    if (!p.email) throw new AdminError("INVALID", "This kind of account needs an email address");
    if (p.kind === "admin") {
      if (!admin.hasOverride) throw new AdminError("FORBIDDEN", "Making a Nexa admin needs admin.override");
      assertConfirm(p.confirm, p.email);
    }
    const memberRole = p.kind === "owner" ? "OWNER" : p.kind === "staff" ? "ADMIN" : p.kind === "tutor" ? "TUTOR" : null;
    if (memberRole && !p.workspaceId) throw new AdminError("INVALID", "A tutor, staff member or owner needs a workspace");
    if (p.workspaceId) await workspaceExists(p.workspaceId);

    if (memberRole && memberRole !== "OWNER" && p.sendInvite) {
      const [r] = await createStaffInvitesFor({ userId: admin.userId, name: admin.name }, p.workspaceId!, { emails: [p.email], role: memberRole }, now);
      if (r?.status === "ALREADY_MEMBER") throw new AdminError("CONFLICT", "They're already a member of that workspace");
      const result: Result = { userId: null, signInCode: null, inviteSent: true };
      const auditId = await prisma.$transaction((tx) => audit(tx, admin, { workspaceId: p.workspaceId, action: ACTION, targetType: "Invite", targetId: null, reason: p.reason, requestId: p.requestId, extra: { kind: p.kind, invited: true }, result }));
      return done({ ...result, auditId });
    }

    await emailFree(p.email);
    const legacy = p.kind === "parent" ? "PARENT" : p.kind === "admin" ? "ADMIN" : "TUTOR";
    const r = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: p.name, email: p.email!, role: legacy, emailConfirmed: true, emailVerified: now,
          ...(p.kind === "admin" ? { platformRole: "NEXA_ADMIN" as const } : {}),
        },
        select: { id: true },
      });
      if (memberRole) {
        await tx.membership.create({ data: { workspaceId: p.workspaceId!, userId: user.id, role: memberRole, invitedById: admin.userId } });
        await tx.tutor.create({ data: { fullName: p.name, email: p.email!, userId: user.id } }).catch(() => undefined);
      }
      const { code } = await setCode(tx, user.id, now);
      const result: Result = { userId: user.id, signInCode: null, inviteSent: false };
      const auditId = await audit(tx, admin, { workspaceId: p.workspaceId ?? null, action: ACTION, targetType: "User", targetId: user.id, reason: p.reason, requestId: p.requestId, extra: { kind: p.kind, role: memberRole }, result });
      return { ...result, signInCode: code, auditId };
    }, TX);
    return done(r);
  });

export const adminCreateWorkspace = writeClient
  .schema(z.object({
    kind: z.enum(["SOLO", "ORGANISATION"]),
    name: z.string().trim().min(2).max(80),
    ownerUserId: id.optional(),
    owner: z.object({ name, email }).optional(),
    timezone: z.string().max(64).optional(),
    startTrial: z.boolean().optional(),
    reason,
    requestId,
  }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const ACTION = "admin.workspace.create";
    type Result = { workspaceId: string; slug: string; ownerUserId: string; trialEndsAt: string | null };
    type Out = Result & { signInCode: string | null; auditId: string | null };
    const prior = await priorResult<Result>(ACTION, p.requestId);
    // A repeat never shows the sign-in code again: it was shown once.
    if (prior) return { ...prior, signInCode: null, auditId: null } satisfies Out;
    if (!!p.ownerUserId === !!p.owner) throw new AdminError("INVALID", "Give either an existing owner or a new one");
    const now = new Date();
    let signInCode: string | null = null;
    let owner: { id: string; name: string; email: string };
    if (p.ownerUserId) {
      const u = await prisma.user.findUnique({ where: { id: p.ownerUserId }, select: { id: true, name: true, email: true, role: true, roleUnconfirmed: true, deletedAt: true, emailIsPlaceholder: true } });
      if (!u || u.deletedAt) throw new AdminError("NOT_FOUND", "No such account");
      if (u.emailIsPlaceholder) throw new AdminError("CONFLICT", "An owner needs a real email address");
      if (u.role === "STUDENT" && !u.roleUnconfirmed) throw new AdminError("CONFLICT", "A student account can't own a workspace. Change its role first");
      if (u.role !== "TUTOR" && u.role !== "ADMIN") await prisma.user.update({ where: { id: u.id }, data: { role: "TUTOR", roleUnconfirmed: false } });
      owner = u;
    } else {
      await emailFree(p.owner!.email);
      const created = await prisma.$transaction(async (tx) => {
        const u = await tx.user.create({ data: { name: p.owner!.name, email: p.owner!.email, role: "TUTOR", emailConfirmed: true, emailVerified: now }, select: { id: true, name: true, email: true } });
        await tx.tutor.create({ data: { fullName: u.name, email: u.email, userId: u.id } }).catch(() => undefined);
        const { code } = await setCode(tx, u.id, now);
        return { u, code };
      }, TX);
      owner = created.u;
      signInCode = created.code;
    }
    const ws = await createWorkspaceFor({ ...owner, emailVerified: true }, { kind: p.kind, name: p.name, timezone: p.timezone, trial: p.startTrial ?? true }, now);
    const result: Result = { workspaceId: ws.workspaceId, slug: ws.slug, ownerUserId: owner.id, trialEndsAt: ws.trialEndsAt };
    const auditId = await prisma.$transaction((tx) => audit(tx, admin, { workspaceId: ws.workspaceId, action: ACTION, targetType: "Workspace", targetId: ws.workspaceId, reason: p.reason, requestId: p.requestId, extra: { kind: p.kind, newOwner: !p.ownerUserId }, result }));
    return done<Out>({ ...result, signInCode, auditId });
  });

export const adminInviteStaff = writeClient
  .schema(z.object({ workspaceId: id, email, role: z.enum(["ADMIN", "TUTOR"]), reason, requestId }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const ACTION = "admin.invite.create";
    type Result = { inviteId: string; expiresAt: string };
    const prior = await priorResult<Result>(ACTION, p.requestId);
    if (prior) return { ...prior, auditId: null };
    await workspaceExists(p.workspaceId);
    const [r] = await createStaffInvitesFor({ userId: admin.userId, name: admin.name }, p.workspaceId, { emails: [p.email], role: p.role });
    if (r?.status === "ALREADY_MEMBER") throw new AdminError("CONFLICT", "They're already a member of that workspace");
    const invite = await prisma.invite.findFirstOrThrow({ where: { workspaceId: p.workspaceId, email: p.email, kind: "STAFF", acceptedAt: null, revokedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, expiresAt: true } });
    const result: Result = { inviteId: invite.id, expiresAt: invite.expiresAt.toISOString() };
    const auditId = await prisma.$transaction((tx) => audit(tx, admin, { workspaceId: p.workspaceId, action: ACTION, targetType: "Invite", targetId: invite.id, reason: p.reason, requestId: p.requestId, extra: { role: p.role }, result }));
    return done({ ...result, auditId });
  });

export const adminBulkCreateAccounts = writeClient
  .schema(z.object({ workspaceId: id, kind: z.enum(["students", "staff"]), fileName: z.string().min(1).max(200), csv: z.string().min(1).max(2_000_000), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    await workspaceExists(p.workspaceId);
    const view = await createImportFor(
      { workspaceId: p.workspaceId, actor: { userId: admin.userId, name: admin.name }, teachingMembershipId: null, actorRole: "NEXA_ADMIN" },
      { kind: p.kind, fileName: p.fileName, text: p.csv },
    );
    const auditId = await prisma.$transaction((tx) => audit(tx, admin, { workspaceId: p.workspaceId, action: "admin.import.create", targetType: "ImportJob", targetId: (view as { id?: string }).id ?? null, reason: p.reason, extra: { kind: p.kind, fileName: p.fileName } }));
    return done({ ...view, auditId });
  });

/* ------------------------------------------------------------------------- */
/* 3.3 Suspend and delete                                                    */
/* ------------------------------------------------------------------------- */

export const adminSuspendUser = writeClient
  .schema(z.object({ userId: id, until: isoDate.nullable().optional(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const now = new Date();
    const until = p.until ? new Date(p.until) : null;
    if (until && until <= now) throw new AdminError("INVALID", "`until` must be in the future");
    return done(await prisma.$transaction(async (tx) => {
      const u = await targetUser(tx, admin, p.userId, "suspend");
      if (u.deletedAt) throw new AdminError("CONFLICT", "This account was deleted");
      const was = suspensionActive(u, now);
      if (was && (u.suspendedUntil?.getTime() ?? null) === (until?.getTime() ?? null)) return { changed: false, suspendedUntil: until?.toISOString() ?? null, sessionsRevoked: 0, auditId: null };
      await tx.user.update({ where: { id: u.id }, data: { suspendedAt: was ? u.suspendedAt : now, suspendedUntil: until, suspendReason: p.reason, suspendedById: admin.userId } });
      const s = await tx.session.deleteMany({ where: { userId: u.id } });
      const auditId = await audit(tx, admin, { action: "admin.user.suspend", targetType: "User", targetId: u.id, reason: p.reason, before: { suspended: was, until: u.suspendedUntil }, after: { until: until?.toISOString() ?? null }, extra: { sessionsRevoked: s.count } });
      return { changed: true, suspendedUntil: until?.toISOString() ?? null, sessionsRevoked: s.count, auditId };
    }, TX));
  });

export const adminUnsuspendUser = writeClient
  .schema(z.object({ userId: id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const u = await targetUser(tx, admin, p.userId, "suspend");
      if (!u.suspendedAt) return { changed: false, auditId: null };
      await tx.user.update({ where: { id: u.id }, data: { suspendedAt: null, suspendedUntil: null, suspendReason: null, suspendedById: null } });
      const auditId = await audit(tx, admin, { action: "admin.user.unsuspend", targetType: "User", targetId: u.id, reason: p.reason, before: { suspendedAt: u.suspendedAt, until: u.suspendedUntil } });
      return { changed: true, auditId };
    }, TX));
  });

export const adminSuspendWorkspace = writeClient
  .schema(z.object({ workspaceId: id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const w = await tx.workspace.findUnique({ where: { id: p.workspaceId }, select: { suspendedAt: true } });
      if (!w) throw new AdminError("NOT_FOUND", "No such workspace");
      if (w.suspendedAt) return { changed: false, auditId: null };
      await tx.workspace.update({ where: { id: p.workspaceId }, data: { suspendedAt: new Date(), suspendReason: p.reason, suspendedById: admin.userId } });
      const auditId = await audit(tx, admin, { workspaceId: p.workspaceId, action: "admin.workspace.suspend", targetType: "Workspace", targetId: p.workspaceId, reason: p.reason });
      return { changed: true, auditId };
    }, TX));
  });

export const adminResumeWorkspace = writeClient
  .schema(z.object({ workspaceId: id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const w = await tx.workspace.findUnique({ where: { id: p.workspaceId }, select: { suspendedAt: true, suspendReason: true } });
      if (!w) throw new AdminError("NOT_FOUND", "No such workspace");
      if (!w.suspendedAt) return { changed: false, auditId: null };
      await tx.workspace.update({ where: { id: p.workspaceId }, data: { suspendedAt: null, suspendReason: null, suspendedById: null } });
      const auditId = await audit(tx, admin, { workspaceId: p.workspaceId, action: "admin.workspace.resume", targetType: "Workspace", targetId: p.workspaceId, reason: p.reason, before: { suspendedAt: w.suspendedAt, reason: w.suspendReason } });
      return { changed: true, auditId };
    }, TX));
  });

export const adminScheduleDeletion = destructiveClient
  .schema(z.object({ userId: id, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const u = await targetUser(prisma, admin, p.userId, "delete");
    assertConfirm(p.confirm, userConfirmToken(u));
    if (u.deletedAt) throw new AdminError("CONFLICT", "This account was already deleted");
    const sole = await soleOwnerOf(u.id);
    if (sole.length) throw new AdminError("CONFLICT", `Move ownership of ${sole.join(", ")} first`);
    const r = await requestAccountDeletionFor(u.id, { actorUserId: admin.userId, workspaceId: null });
    const auditId = r.alreadyRequested ? null : await prisma.$transaction((tx) => audit(tx, admin, { action: "admin.user.deletion_schedule", targetType: "User", targetId: u.id, reason: p.reason, extra: { dueAt: r.deleteOn } }));
    return done({ dueAt: r.deleteOn, alreadyScheduled: r.alreadyRequested, auditId });
  });

export const adminCancelDeletion = writeClient
  .schema(z.object({ userId: id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const u = await targetUser(prisma, admin, p.userId, "other");
    const r = await cancelDeletionFor(u.id, admin.userId, null);
    const auditId = r.cancelled ? await prisma.$transaction((tx) => audit(tx, admin, { action: "admin.user.deletion_cancel", targetType: "User", targetId: u.id, reason: p.reason })) : null;
    return done({ changed: r.cancelled, auditId });
  });

export const adminDeleteNow = destructiveClient
  .schema(z.object({ userId: id, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    if (!accountDeletionsEnabled()) throw new AdminError("DISABLED", "Account deletions are switched off on this deployment (ACCOUNT_DELETIONS)");
    const u = await targetUser(prisma, admin, p.userId, "delete");
    assertConfirm(p.confirm, userConfirmToken(u));
    if (u.deletedAt) throw new AdminError("CONFLICT", "This account was already deleted");
    const sole = await soleOwnerOf(u.id);
    if (sole.length) throw new AdminError("CONFLICT", `Move ownership of ${sole.join(", ")} first`);
    // The audit row goes first, so the record survives even if anonymising fails part-way.
    const auditId = await prisma.$transaction((tx) => audit(tx, admin, { action: "admin.user.delete_now", targetType: "User", targetId: u.id, reason: p.reason }));
    const now = new Date();
    await anonymiseAccount(u.id, now);
    return done({ deletedAt: now.toISOString(), auditId });
  });

/* ------------------------------------------------------------------------- */
/* 3.4 Roles and links                                                       */
/* ------------------------------------------------------------------------- */

export const adminSetPlatformRole = destructiveClient
  .schema(z.object({ userId: id, platformRole: z.enum(["USER", "NEXA_ADMIN"]), reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const u = await targetUser(tx, admin, p.userId, p.platformRole === "USER" ? "demote" : "other");
      assertConfirm(p.confirm, userConfirmToken(u));
      if (u.deletedAt) throw new AdminError("CONFLICT", "This account was deleted");
      if (u.platformRole === p.platformRole) return { changed: false, auditId: null };
      let legacy: "ADMIN" | "TUTOR" | "STUDENT" | "PARENT" = "ADMIN";
      if (p.platformRole === "USER") {
        const others = await tx.user.count({ where: { platformRole: "NEXA_ADMIN", deletedAt: null, id: { not: u.id } } });
        if (others === 0) throw new AdminError("CONFLICT", "That's the last Nexa admin");
        const [memberships, learners, guardianOf] = await Promise.all([
          tx.membership.count({ where: { userId: u.id, status: "ACTIVE" } }),
          tx.learner.count({ where: { userId: u.id } }),
          tx.guardianship.count({ where: { guardianUserId: u.id, status: "ACTIVE" } }),
        ]);
        legacy = legacyRoleFromTenancy({ memberships, learners, guardianOf });
      }
      await tx.user.update({ where: { id: u.id }, data: { platformRole: p.platformRole, role: legacy } });
      await tx.session.deleteMany({ where: { userId: u.id } });
      const auditId = await audit(tx, admin, { action: "admin.user.platform_role", targetType: "User", targetId: u.id, reason: p.reason, before: { platformRole: u.platformRole, role: u.role }, after: { platformRole: p.platformRole, role: legacy } });
      return { changed: true, auditId };
    }, TX));
  });

export const adminSetLegacyRole = writeClient
  .schema(z.object({ userId: id, role: z.enum(["STUDENT", "TUTOR", "ADMIN", "PARENT"]), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const u = await targetUser(tx, admin, p.userId, "other");
      if (u.role === p.role) return { changed: false, auditId: null };
      if (p.role === "ADMIN" && u.platformRole !== "NEXA_ADMIN") throw new AdminError("CONFLICT", "The ADMIN legacy role goes with NEXA_ADMIN; use adminSetPlatformRole");
      if (u.platformRole === "NEXA_ADMIN") throw new AdminError("CONFLICT", "A Nexa admin keeps the ADMIN legacy role; use adminSetPlatformRole");
      await tx.user.update({ where: { id: u.id }, data: { role: p.role, roleUnconfirmed: false } });
      const auditId = await audit(tx, admin, { action: "admin.user.legacy_role", targetType: "User", targetId: u.id, reason: p.reason, before: { role: u.role }, after: { role: p.role } });
      return { changed: true, auditId };
    }, TX));
  });

export const adminSetMembership = writeClient
  .schema(z.object({
    membershipId: id, role: role.optional(), presetRole: z.string().max(40).nullable().optional(), customRoleId: id.nullable().optional(),
    branchIds: z.array(id).max(100).optional(), status: z.enum(["ACTIVE", "SUSPENDED"]).optional(), reason,
  }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const m = await tx.membership.findUnique({ where: { id: p.membershipId }, select: { id: true, workspaceId: true, userId: true, role: true, status: true, presetRole: true, customRoleId: true, branchIds: true } });
      if (!m) throw new AdminError("NOT_FOUND", "No such membership");
      if (m.userId === admin.userId) throw new AdminError("FORBIDDEN", "You can't change your own membership here");
      if (p.presetRole && !(p.presetRole in ROLE_PRESETS)) throw new AdminError("INVALID", `Unknown preset ${p.presetRole}`);
      if (p.customRoleId && !(await tx.workspaceRole.count({ where: { id: p.customRoleId, workspaceId: m.workspaceId } }))) throw new AdminError("INVALID", "That role isn't in this workspace");
      if (p.branchIds?.length && (await tx.branch.count({ where: { id: { in: p.branchIds }, workspaceId: m.workspaceId } })) !== new Set(p.branchIds).size) throw new AdminError("INVALID", "A branch isn't in this workspace");
      const after = {
        role: p.role ?? m.role, status: p.status ?? m.status,
        presetRole: p.presetRole !== undefined ? p.presetRole : m.presetRole,
        customRoleId: p.customRoleId !== undefined ? p.customRoleId : m.customRoleId,
        branchIds: p.branchIds ?? m.branchIds,
      };
      const before = { role: m.role, status: m.status, presetRole: m.presetRole, customRoleId: m.customRoleId, branchIds: m.branchIds };
      if (JSON.stringify(before) === JSON.stringify(after)) return { changed: false, before, after, auditId: null };
      const losesOwner = m.role === "OWNER" && m.status === "ACTIVE" && (after.role !== "OWNER" || after.status !== "ACTIVE");
      if (losesOwner && !(await tx.membership.count({ where: { workspaceId: m.workspaceId, role: "OWNER", status: "ACTIVE", id: { not: m.id } } }))) {
        throw new AdminError("CONFLICT", "That would leave the workspace without an owner; transfer ownership first");
      }
      await tx.membership.update({ where: { id: m.id }, data: after });
      const auditId = await audit(tx, admin, { workspaceId: m.workspaceId, action: "admin.membership.update", targetType: "Membership", targetId: m.id, reason: p.reason, before, after });
      return { changed: true, before, after, auditId };
    }, TX));
  });

export const adminSetTeamMembership = writeClient
  .schema(z.object({ membershipId: id, teamId: id, member: z.boolean(), isLead: z.boolean().optional(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const [m, t] = await Promise.all([
        tx.membership.findUnique({ where: { id: p.membershipId }, select: { workspaceId: true } }),
        tx.team.findUnique({ where: { id: p.teamId }, select: { workspaceId: true } }),
      ]);
      if (!m || !t) throw new AdminError("NOT_FOUND", "No such membership or team");
      if (m.workspaceId !== t.workspaceId) throw new AdminError("INVALID", "The team is in another workspace");
      const key = { teamId_membershipId: { teamId: p.teamId, membershipId: p.membershipId } };
      const cur = await tx.teamMember.findUnique({ where: key, select: { isLead: true } });
      if (!p.member) {
        if (!cur) return { changed: false, auditId: null };
        await tx.teamMember.delete({ where: key });
      } else {
        const isLead = p.isLead ?? cur?.isLead ?? false;
        if (cur && cur.isLead === isLead) return { changed: false, auditId: null };
        await tx.teamMember.upsert({ where: key, create: { teamId: p.teamId, membershipId: p.membershipId, isLead }, update: { isLead } });
      }
      const auditId = await audit(tx, admin, { workspaceId: m.workspaceId, action: "admin.team_member.set", targetType: "Membership", targetId: p.membershipId, reason: p.reason, before: cur, after: p.member ? { teamId: p.teamId, isLead: p.isLead ?? cur?.isLead ?? false } : null });
      return { changed: true, auditId };
    }, TX));
  });

export const adminTransferOwnership = destructiveClient
  .schema(z.object({ workspaceId: id, toUserId: id, demoteFormerTo: z.enum(["ADMIN", "TUTOR"]).optional(), reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const w = await tx.workspace.findUnique({ where: { id: p.workspaceId }, select: { slug: true } });
      if (!w) throw new AdminError("NOT_FOUND", "No such workspace");
      assertConfirm(p.confirm, w.slug);
      const to = await tx.user.findUnique({ where: { id: p.toUserId }, select: { id: true, email: true, deletedAt: true, emailIsPlaceholder: true } });
      if (!to || to.deletedAt) throw new AdminError("NOT_FOUND", "No such account");
      if (to.emailIsPlaceholder) throw new AdminError("CONFLICT", "An owner needs a real email address");
      const former = await tx.membership.findMany({ where: { workspaceId: p.workspaceId, role: "OWNER", userId: { not: to.id } }, select: { id: true, userId: true } });
      await tx.membership.upsert({
        where: { workspaceId_userId: { workspaceId: p.workspaceId, userId: to.id } },
        create: { workspaceId: p.workspaceId, userId: to.id, role: "OWNER", invitedById: admin.userId },
        update: { role: "OWNER", status: "ACTIVE", presetRole: null, customRoleId: null, branchIds: [] },
      });
      if (former.length) await tx.membership.updateMany({ where: { id: { in: former.map((f) => f.id) } }, data: { role: p.demoteFormerTo ?? "ADMIN" } });
      await tx.user.updateMany({ where: { id: to.id, role: { in: ["STUDENT", "PARENT"] } }, data: { role: "TUTOR", roleUnconfirmed: false } });
      await tx.subscription.updateMany({ where: { workspaceId: p.workspaceId }, data: { billingEmail: to.email } });
      const auditId = await audit(tx, admin, { workspaceId: p.workspaceId, action: "admin.workspace.transfer_ownership", targetType: "Workspace", targetId: p.workspaceId, reason: p.reason, before: { owners: former.map((f) => f.userId) }, after: { owner: to.id, formerBecame: p.demoteFormerTo ?? "ADMIN" } });
      return { ownerUserId: to.id, former: former.map((f) => f.userId), auditId };
    }, TX));
  });

export const adminLinkGuardian = writeClient
  .schema(z.object({ guardianUserId: id, studentUserId: id, relationship: z.enum(["PARENT", "GUARDIAN", "OTHER"]), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    if (p.guardianUserId === p.studentUserId) throw new AdminError("INVALID", "Someone can't be their own guardian");
    return done(await prisma.$transaction(async (tx) => {
      const n = await tx.user.count({ where: { id: { in: [p.guardianUserId, p.studentUserId] }, deletedAt: null } });
      if (n !== 2) throw new AdminError("NOT_FOUND", "No such account");
      const key = { guardianUserId_studentUserId: { guardianUserId: p.guardianUserId, studentUserId: p.studentUserId } };
      const cur = await tx.guardianship.findUnique({ where: key, select: { id: true, status: true, relationship: true } });
      if (cur?.status === "ACTIVE" && cur.relationship === p.relationship) return { changed: false, guardianshipId: cur.id, auditId: null };
      const now = new Date();
      const g = await tx.guardianship.upsert({
        where: key,
        create: { guardianUserId: p.guardianUserId, studentUserId: p.studentUserId, relationship: p.relationship, status: "ACTIVE", consentAt: now, consentVersion: "nexa-support" },
        update: { relationship: p.relationship, status: "ACTIVE", consentAt: now, consentVersion: "nexa-support" },
        select: { id: true },
      });
      await tx.user.updateMany({ where: { id: p.guardianUserId, role: "STUDENT", roleUnconfirmed: true }, data: { role: "PARENT", roleUnconfirmed: false } });
      const auditId = await audit(tx, admin, { action: "admin.guardianship.link", targetType: "Guardianship", targetId: g.id, reason: p.reason, before: cur, after: { status: "ACTIVE", relationship: p.relationship } });
      return { changed: true, guardianshipId: g.id, auditId };
    }, TX));
  });

export const adminUnlinkGuardian = writeClient
  .schema(z.object({ guardianshipId: id, reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const g = await tx.guardianship.findUnique({ where: { id: p.guardianshipId }, select: { status: true } });
      if (!g) throw new AdminError("NOT_FOUND", "No such guardianship");
      if (g.status === "REVOKED") return { changed: false, auditId: null };
      await tx.guardianship.update({ where: { id: p.guardianshipId }, data: { status: "REVOKED" } });
      const auditId = await audit(tx, admin, { action: "admin.guardianship.unlink", targetType: "Guardianship", targetId: p.guardianshipId, reason: p.reason, before: { status: g.status } });
      return { changed: true, auditId };
    }, TX));
  });

/**
 * A new learner row in the target workspace; the old one is archived and its
 * enrolments dropped. Fees, bookings and reports stay with the old row.
 */
export const adminMoveLearner = destructiveClient
  .schema(z.object({ learnerId: id, toWorkspaceId: id, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const l = await tx.learner.findUnique({ where: { id: p.learnerId }, select: { id: true, workspaceId: true, userId: true, isMinor: true, paymentVisible: true, consentAttestedAt: true, consentAttestedBy: true, status: true } });
      if (!l) throw new AdminError("NOT_FOUND", "No such learner");
      const u = await targetUser(tx, admin, l.userId, "other");
      assertConfirm(p.confirm, userConfirmToken(u));
      if (l.workspaceId === p.toWorkspaceId) throw new AdminError("INVALID", "They're already in that workspace");
      await workspaceExists(p.toWorkspaceId);
      if (await tx.learner.count({ where: { workspaceId: p.toWorkspaceId, userId: l.userId } })) throw new AdminError("CONFLICT", "They already have a learner row in that workspace");
      const now = new Date();
      const moved = await tx.learner.create({
        data: { workspaceId: p.toWorkspaceId, userId: l.userId, isMinor: l.isMinor, paymentVisible: l.paymentVisible, consentAttestedAt: l.consentAttestedAt, consentAttestedBy: l.consentAttestedBy },
        select: { id: true },
      });
      const closed = await tx.enrollment.updateMany({ where: { learnerId: l.id, status: "ACTIVE" }, data: { status: "DROPPED", endedAt: now } });
      await tx.learner.update({ where: { id: l.id }, data: { status: "ARCHIVED" } });
      await tx.user.updateMany({ where: { id: l.userId, managedByWorkspaceId: l.workspaceId }, data: { managedByWorkspaceId: p.toWorkspaceId } });
      const auditId = await audit(tx, admin, { workspaceId: p.toWorkspaceId, action: "admin.learner.move", targetType: "Learner", targetId: l.id, reason: p.reason, before: { workspaceId: l.workspaceId, learnerId: l.id }, after: { workspaceId: p.toWorkspaceId, learnerId: moved.id }, extra: { closedEnrolments: closed.count } });
      return { learnerId: moved.id, closedEnrolments: closed.count, auditId };
    }, TX));
  });

/* ------------------------------------------------------------------------- */
/* 3.5 Security                                                              */
/* ------------------------------------------------------------------------- */

export const adminForcePasswordReset = writeClient
  .schema(z.object({ userId: id, sendEmail: z.boolean(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const now = new Date();
    const r = await prisma.$transaction(async (tx) => {
      const u = await targetUser(tx, admin, p.userId, "other");
      if (u.deletedAt) throw new AdminError("CONFLICT", "This account was deleted");
      const emailable = p.sendEmail && !u.emailIsPlaceholder;
      let signInCode: string | null = null;
      if (emailable) {
        await tx.user.update({ where: { id: u.id }, data: { password: "" } });
        await tx.account.updateMany({ where: { userId: u.id, providerId: "credential" }, data: { password: null } });
      } else {
        signInCode = (await setCode(tx, u.id, now)).code;
      }
      const s = await tx.session.deleteMany({ where: { userId: u.id } });
      const auditId = await audit(tx, admin, { action: "admin.user.force_password_reset", targetType: "User", targetId: u.id, reason: p.reason, extra: { emailed: emailable, codeIssued: !!signInCode, sessionsRevoked: s.count } });
      return { sessionsRevoked: s.count, emailed: emailable, signInCode, email: u.email, auditId };
    }, TX);
    if (r.emailed) await requestPasswordReset(r.email);
    return done({ sessionsRevoked: r.sessionsRevoked, emailed: r.emailed, signInCode: r.signInCode, auditId: r.auditId });
  });

export const adminRevokeSessions = writeClient
  .schema(z.object({ userId: id, sessionId: id.optional(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const u = await targetUser(tx, admin, p.userId, "other");
      const s = await tx.session.deleteMany({ where: { userId: u.id, ...(p.sessionId ? { id: p.sessionId } : {}) } });
      const auditId = await audit(tx, admin, { action: "admin.user.revoke_sessions", targetType: "User", targetId: u.id, reason: p.reason, extra: { sessionId: p.sessionId ?? null, revoked: s.count } });
      return { revoked: s.count, auditId };
    }, TX));
  });

export const adminResetTwoFactor = destructiveClient
  .schema(z.object({ userId: id, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const u = await targetUser(tx, admin, p.userId, "reset_2fa");
      assertConfirm(p.confirm, userConfirmToken(u));
      const rows = await tx.twoFactor.deleteMany({ where: { userId: u.id } });
      if (!u.twoFactorEnabled && rows.count === 0) return { changed: false, auditId: null };
      await tx.user.update({ where: { id: u.id }, data: { twoFactorEnabled: false } });
      const s = await tx.session.deleteMany({ where: { userId: u.id } });
      const auditId = await audit(tx, admin, { action: "admin.user.reset_2fa", targetType: "User", targetId: u.id, reason: p.reason, extra: { rows: rows.count, sessionsRevoked: s.count } });
      return { changed: true, auditId };
    }, TX));
  });

export const adminSetEmailVerified = writeClient
  .schema(z.object({ userId: id, verified: z.boolean(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const u = await targetUser(tx, admin, p.userId, "other");
      if (u.emailConfirmed === p.verified) return { changed: false, auditId: null };
      await tx.user.update({ where: { id: u.id }, data: { emailConfirmed: p.verified, emailVerified: p.verified ? new Date() : null } });
      const auditId = await audit(tx, admin, { action: "admin.user.email_verified", targetType: "User", targetId: u.id, reason: p.reason, before: { verified: u.emailConfirmed }, after: { verified: p.verified } });
      return { changed: true, auditId };
    }, TX));
  });

/** Changes the sign-in email. The old address gets the usual "email changed" message with its 7-day undo link. */
export const adminChangeEmail = destructiveClient
  .schema(z.object({ userId: id, newEmail: email, markVerified: z.boolean(), notifyOld: z.boolean(), reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const now = new Date();
    const u = await targetUser(prisma, admin, p.userId, "other");
    assertConfirm(p.confirm, userConfirmToken(u));
    if (u.deletedAt) throw new AdminError("CONFLICT", "This account was deleted");
    if (u.email.toLowerCase() === p.newEmail) return done({ email: u.email, auditId: null });
    await emailFree(p.newEmail, u.id);
    const notify = p.notifyOld && !u.emailIsPlaceholder;
    const revert = randomBytes(32).toString("base64url");
    const key = `account:email-changed:admin:${u.id}:${now.getTime()}`;
    const auditId = await prisma.$transaction(async (tx) => {
      await tx.emailChangeRequest.create({
        data: {
          userId: u.id, oldEmail: u.email, newEmail: p.newEmail, confirmTokenHash: sha(randomBytes(32).toString("base64url")), expiresAt: now, confirmedAt: now,
          ...(notify ? { revertTokenHash: sha(revert), revertExpiresAt: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000) } : {}),
        },
      });
      await tx.user.update({ where: { id: u.id }, data: { email: p.newEmail, emailIsPlaceholder: false, emailConfirmed: p.markVerified, emailVerified: p.markVerified ? now : null } });
      await tx.student.updateMany({ where: { userId: u.id }, data: { email: p.newEmail } });
      await tx.tutor.updateMany({ where: { userId: u.id }, data: { email: p.newEmail } });
      await tx.session.deleteMany({ where: { userId: u.id } });
      if (notify) {
        await enqueueEmail(tx, {
          key, template: "account:email-changed", to: u.email, userId: u.id, workspaceId: null, category: "ACCOUNT", priority: "AUTH",
          data: { name: u.name, newEmail: p.newEmail, tokenSealed: sealForQueue(revert) },
        });
      }
      return audit(tx, admin, { action: "admin.user.change_email", targetType: "User", targetId: u.id, reason: p.reason, before: { email: u.email }, after: { email: p.newEmail, verified: p.markVerified }, extra: { notifiedOld: notify } });
    }, TX);
    if (notify) await sendQueuedNow([key]);
    return done({ email: p.newEmail, auditId });
  });
