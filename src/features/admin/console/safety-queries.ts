/**
 * Trust and safety, read side (docs/revamp/contracts/admin.md 8.9, 8.10):
 * auth events, sign-up velocity, blocked IPs, flagged study chats and
 * announcements. Server only. Every query needs admin.console except
 * `adminViewStudyChat`, which needs admin.security and is audited.
 * `...For` variants feed the CSV route.
 */

import "server-only";

import { announcementStatus, type AnnouncementStatus, type Targets } from "@/features/notifications/announcements/core";
import { announcementReach } from "@/features/notifications/announcements/data";
import { ipBlocked } from "@/features/auth/abuse-core";
import { blockedCidrs } from "@/features/auth/abuse";
import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";

import { audit, requireAdmin, TX } from "./client";
import { AdminError, DAY_MS, decodeCursor, pageLimit, pageOf } from "./core";

const HOUR_MS = 3_600_000;
const AUTH_KINDS = ["SIGN_IN_FAILED", "SIGN_IN_OK", "SIGN_UP", "LOCKED", "UNLOCKED", "BLOCKED_IP"] as const;
type AuthKind = (typeof AUTH_KINDS)[number];

function dateOr(s: string | undefined, label: string): Date | undefined {
  if (!s) return undefined;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new AdminError("INVALID", `${label} must be a date`);
  return d;
}

function range(from?: string, to?: string): { gte?: Date; lt?: Date } | undefined {
  const gte = dateOr(from, "From"), lt = dateOr(to, "To");
  return gte || lt ? { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) } : undefined;
}

/* ------------------------------------------------------------------------- */
/* 8.10 Auth events                                                          */
/* ------------------------------------------------------------------------- */

export type AuthEventRow = { id: string; at: string; kind: AuthKind; user: { id: string; name: string; email: string } | null; ip: string | null; userAgent: string | null };
export type AuthEventFilter = { kind?: string; userId?: string; ip?: string; from?: string; to?: string; cursor?: string; limit?: number };

export async function authEventsFor(f: AuthEventFilter, opts: { max?: number } = {}) {
  if (f.kind && !(AUTH_KINDS as readonly string[]).includes(f.kind)) throw new AdminError("INVALID", "Unknown event kind");
  const take = opts.max ?? pageLimit(f.limit);
  const c = decodeCursor(f.cursor);
  const at = range(f.from, f.to);
  const rows = await prisma.authEvent.findMany({
    where: {
      ...(f.kind ? { kind: f.kind as AuthKind } : {}),
      ...(f.userId ? { userId: f.userId } : {}),
      ...(f.ip ? { ip: f.ip.trim() } : {}),
      ...(at ? { createdAt: at } : {}),
      ...(c ? { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
  });
  const page = pageOf(rows, take, (r) => r.createdAt);
  const ids = [...new Set(page.rows.map((r) => r.userId).filter((x): x is string => !!x))];
  const users = new Map((ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : []).map((u) => [u.id, u]));
  return {
    nextCursor: page.nextCursor,
    rows: page.rows.map((r): AuthEventRow => ({ id: r.id, at: r.createdAt.toISOString(), kind: r.kind, user: (r.userId && users.get(r.userId)) || null, ip: r.ip, userAgent: r.userAgent })),
  };
}

export async function adminAuthEvents(f: AuthEventFilter) {
  await requireAdmin();
  return authEventsFor(f);
}

/** Sign-ups and failed sign-ins per hour, and the busiest addresses, over the last `hours` (1 to 168). */
export async function adminSignupVelocity(input: { hours?: number } = {}, now: Date = new Date()) {
  await requireAdmin();
  const hours = Math.min(Math.max(Math.trunc(input.hours ?? 48), 1), 168);
  const end = Math.ceil(now.getTime() / HOUR_MS) * HOUR_MS;
  const since = new Date(end - hours * HOUR_MS);
  const rows = await prisma.authEvent.findMany({
    where: { kind: { in: ["SIGN_UP", "SIGN_IN_FAILED"] }, createdAt: { gte: since } },
    select: { kind: true, ip: true, createdAt: true },
  });
  const perHour = Array.from({ length: hours }, (_, i) => ({ hour: new Date(since.getTime() + i * HOUR_MS).toISOString(), signUps: 0, failedSignIns: 0 }));
  const byIp = new Map<string, { ip: string; signUps: number; failedSignIns: number }>();
  for (const r of rows) {
    const slot = perHour[Math.floor((r.createdAt.getTime() - since.getTime()) / HOUR_MS)];
    const up = r.kind === "SIGN_UP";
    if (slot) { if (up) slot.signUps++; else slot.failedSignIns++; }
    if (!r.ip) continue;
    const s = byIp.get(r.ip) ?? { ip: r.ip, signUps: 0, failedSignIns: 0 };
    if (up) s.signUps++; else s.failedSignIns++;
    byIp.set(r.ip, s);
  }
  const cidrs = await blockedCidrs(now);
  const topIps = [...byIp.values()]
    .sort((a, b) => b.signUps + b.failedSignIns - (a.signUps + a.failedSignIns))
    .slice(0, 20)
    .map((s) => ({ ...s, blocked: ipBlocked(s.ip, cidrs) }));
  return { perHour, topIps };
}

/* ------------------------------------------------------------------------- */
/* 8.10 Blocked IPs                                                          */
/* ------------------------------------------------------------------------- */

export type BlockedIpRow = { id: string; cidr: string; reason: string; expiresAt: string | null; createdBy: { id: string; name: string } | null; createdAt: string; removedAt: string | null; active: boolean };

/** Live blocks first; `all` adds expired and removed ones (last 90 days). */
export async function adminListBlockedIps(input: { all?: boolean } = {}, now: Date = new Date()): Promise<BlockedIpRow[]> {
  await requireAdmin();
  const live = { removedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } satisfies Prisma.BlockedIpWhereInput;
  const rows = await prisma.blockedIp.findMany({
    where: input.all ? { createdAt: { gte: new Date(now.getTime() - 90 * DAY_MS) } } : live,
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  const ids = [...new Set(rows.map((r) => r.createdById))];
  const by = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u]));
  return rows
    .map((r) => ({
      id: r.id, cidr: r.cidr, reason: r.reason, expiresAt: r.expiresAt?.toISOString() ?? null, createdBy: by.get(r.createdById) ?? null,
      createdAt: r.createdAt.toISOString(), removedAt: r.removedAt?.toISOString() ?? null,
      active: !r.removedAt && (!r.expiresAt || r.expiresAt > now),
    }))
    .sort((a, b) => Number(b.active) - Number(a.active));
}

/* ------------------------------------------------------------------------- */
/* 8.10 Flagged study chats                                                  */
/* ------------------------------------------------------------------------- */

export type FlaggedStudyChatRow = {
  id: string; chatId: string; workspace: { id: string; name: string }; course: { id: string; name: string };
  student: { id: string; name: string }; flaggedAt: string; concern: string | null; excerpt: string; riskAlertId: string | null;
};

/** Chats where a message raised a concern, every workspace, newest flag first. The excerpt is the latest flagged message. */
export async function adminFlaggedStudyChats(f: { workspaceId?: string; from?: string; to?: string; cursor?: string; limit?: number }) {
  await requireAdmin();
  const take = pageLimit(f.limit);
  const c = decodeCursor(f.cursor);
  const at = range(f.from, f.to);
  const chats = await prisma.studyChat.findMany({
    where: {
      flaggedAt: at ? { not: null, ...at } : { not: null },
      ...(f.workspaceId ? { workspaceId: f.workspaceId } : {}),
      ...(c ? { OR: [{ flaggedAt: { lt: c.at } }, { flaggedAt: c.at, id: { lt: c.id } }] } : {}),
    },
    orderBy: [{ flaggedAt: "desc" }, { id: "desc" }],
    take: take + 1,
    select: {
      id: true, flaggedAt: true, courseId: true, studentUserId: true,
      workspace: { select: { id: true, name: true } },
      course: { select: { id: true, name: true } },
      messages: { where: { concern: { not: "none" } }, orderBy: { createdAt: "desc" }, take: 1, select: { content: true, concern: true } },
    },
  });
  const page = pageOf(chats, take, (r) => r.flaggedAt!);
  const studentIds = [...new Set(page.rows.map((r) => r.studentUserId))];
  const [students, alerts] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: studentIds } }, select: { id: true, name: true } }),
    prisma.riskAlert.findMany({
      where: { openKey: { in: page.rows.map((r) => `${r.courseId}:${r.studentUserId}`) } },
      select: { id: true, openKey: true },
    }),
  ]);
  const name = new Map(students.map((s) => [s.id, s.name]));
  const alert = new Map(alerts.map((a) => [a.openKey!, a.id]));
  return {
    nextCursor: page.nextCursor,
    rows: page.rows.map((r): FlaggedStudyChatRow => ({
      id: r.id, chatId: r.id, workspace: r.workspace, course: r.course,
      student: { id: r.studentUserId, name: name.get(r.studentUserId) ?? "Deleted account" },
      flaggedAt: r.flaggedAt!.toISOString(), concern: r.messages[0]?.concern ?? null,
      excerpt: (r.messages[0]?.content ?? "").slice(0, 300),
      riskAlertId: alert.get(`${r.courseId}:${r.studentUserId}`) ?? null,
    })),
  };
}

/** The whole chat. Needs admin.security and writes an `admin.study_chat.view` audit row: these are minors' private messages. */
export async function adminViewStudyChat(input: { chatId: string; reason: string }) {
  const admin = await requireAdmin("admin.security");
  const why = input.reason?.trim() ?? "";
  if (why.length < 3 || why.length > 500) throw new AdminError("INVALID", "Give a reason (3 to 500 characters)");
  return prisma.$transaction(async (tx) => {
    const chat = await tx.studyChat.findUnique({
      where: { id: input.chatId },
      select: {
        id: true, title: true, flaggedAt: true, createdAt: true, studentUserId: true, workspaceId: true,
        workspace: { select: { id: true, name: true } }, course: { select: { id: true, name: true } },
        messages: { orderBy: { createdAt: "asc" }, select: { id: true, role: true, content: true, concern: true, outOfScope: true, createdAt: true } },
      },
    });
    if (!chat) throw new AdminError("NOT_FOUND", "No such chat");
    const student = await tx.user.findUnique({ where: { id: chat.studentUserId }, select: { id: true, name: true } });
    const auditId = await audit(tx, admin, { workspaceId: chat.workspaceId, action: "admin.study_chat.view", targetType: "StudyChat", targetId: chat.id, reason: why, extra: { messages: chat.messages.length } });
    return {
      auditId,
      chat: {
        id: chat.id, title: chat.title, flaggedAt: chat.flaggedAt?.toISOString() ?? null, createdAt: chat.createdAt.toISOString(),
        workspace: chat.workspace, course: chat.course, student: student ?? { id: chat.studentUserId, name: "Deleted account" },
        messages: chat.messages.map((m) => ({ id: m.id, role: m.role, content: m.content, concern: m.concern, outOfScope: m.outOfScope, at: m.createdAt.toISOString() })),
      },
    };
  }, TX);
}

/* ------------------------------------------------------------------------- */
/* 8.9 Announcements                                                         */
/* ------------------------------------------------------------------------- */

export type AnnouncementRow = {
  id: string; kind: "INFO" | "WARNING" | "MAINTENANCE"; title: string; body: string; linkUrl: string | null;
  startsAt: string; endsAt: string; dismissible: boolean; status: AnnouncementStatus;
  personas: string[]; workspaceIds: string[]; branchIds: string[]; tierKeys: string[];
  createdBy: { id: string; name: string } | null; createdAt: string; updatedAt: string; archivedAt: string | null;
  dismissals: number; reach: number;
};

function statusWhere(s: AnnouncementStatus | undefined, now: Date): Prisma.AnnouncementWhereInput {
  switch (s) {
    case "archived": return { archivedAt: { not: null } };
    case "scheduled": return { archivedAt: null, startsAt: { gt: now } };
    case "live": return { archivedAt: null, startsAt: { lte: now }, endsAt: { gt: now } };
    case "ended": return { archivedAt: null, endsAt: { lte: now } };
    default: return {};
  }
}

/** Newest first. `reach` is today's approximate audience (see `adminPreviewAnnouncementReach`). */
export async function adminListAnnouncements(f: { status?: AnnouncementStatus; cursor?: string; limit?: number } = {}, now: Date = new Date()) {
  await requireAdmin();
  const take = pageLimit(f.limit);
  const c = decodeCursor(f.cursor);
  const rows = await prisma.announcement.findMany({
    where: { ...statusWhere(f.status, now), ...(c ? { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    include: { _count: { select: { dismissals: true } } },
  });
  const page = pageOf(rows, take, (r) => r.createdAt);
  const by = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(page.rows.map((r) => r.createdById))] } }, select: { id: true, name: true } })).map((u) => [u.id, u]));
  const reach = await Promise.all(page.rows.map((r) => announcementReach({ personas: r.personas, workspaceIds: r.workspaceIds, branchIds: r.branchIds, tierKeys: r.tierKeys })));
  return {
    nextCursor: page.nextCursor,
    rows: page.rows.map((r, i): AnnouncementRow => ({
      id: r.id, kind: r.kind, title: r.title, body: r.body, linkUrl: r.linkUrl,
      startsAt: r.startsAt.toISOString(), endsAt: r.endsAt.toISOString(), dismissible: r.kind === "MAINTENANCE" ? false : r.dismissible,
      status: announcementStatus(r, now), personas: r.personas, workspaceIds: r.workspaceIds, branchIds: r.branchIds, tierKeys: r.tierKeys,
      createdBy: by.get(r.createdById) ?? null, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(), archivedAt: r.archivedAt?.toISOString() ?? null,
      dismissals: r._count.dismissals, reach: reach[i].users,
    })),
  };
}

/** Roughly how many people and workspaces these targets reach today. */
export async function adminPreviewAnnouncementReach(t: Partial<Targets>) {
  await requireAdmin();
  return announcementReach({ personas: t.personas ?? [], workspaceIds: t.workspaceIds ?? [], branchIds: t.branchIds ?? [], tierKeys: t.tierKeys ?? [] });
}
