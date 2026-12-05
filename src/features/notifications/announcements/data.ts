/**
 * Announcements, database side (docs/revamp/contracts/admin.md 8.9): what a
 * viewer sees now, and how many people a set of targets reaches. Server only.
 */

import "server-only";

import { derivedTier } from "@/features/billing/pricing";
import { prisma } from "@/lib/db";
import type { Viewer } from "@/lib/viewer";

import { dismissibleFor, targetMatches, type Audience, type Targets } from "./core";

export type ActiveAnnouncement = { id: string; kind: "INFO" | "WARNING" | "MAINTENANCE"; title: string; body: string; linkUrl: string | null; dismissible: boolean; endsAt: string };

/** Plan of each course, from its switched-on services. */
async function tiersOf(courseIds: string[]): Promise<string[]> {
  if (!courseIds.length) return [];
  const rows = await prisma.courseService.findMany({ where: { courseId: { in: courseIds }, enabled: true }, select: { courseId: true, serviceKey: true } });
  const keys = new Map<string, string[]>(courseIds.map((id) => [id, []]));
  for (const r of rows) keys.get(r.courseId)?.push(r.serviceKey);
  return [...new Set([...keys.values()].map((k) => derivedTier(k)))];
}

/** The courses that put this viewer in a plan: staff, their workspace's; learners and guardians, the enrolled ones. */
async function viewerCourseIds(viewer: Viewer): Promise<string[]> {
  if (viewer.persona === "staff" && viewer.workspace) {
    return (await prisma.course.findMany({ where: { workspaceId: viewer.workspace.id }, select: { id: true } })).map((c) => c.id);
  }
  const userIds = viewer.persona === "guardian" ? viewer.children.map((c) => c.userId) : [viewer.user.id];
  const rows = await prisma.enrollment.findMany({ where: { learner: { userId: { in: userIds } }, status: "ACTIVE" }, select: { courseId: true }, distinct: ["courseId"] });
  return rows.map((r) => r.courseId);
}

async function viewerBranchIds(viewer: Viewer, courseIds: () => Promise<string[]>): Promise<string[]> {
  const out = new Set<string>(viewer.membership?.branchIds ?? []);
  if (viewer.membership?.teamIds.length) {
    for (const t of await prisma.team.findMany({ where: { id: { in: viewer.membership.teamIds } }, select: { branchId: true } })) if (t.branchId) out.add(t.branchId);
  }
  if (viewer.persona !== "staff") {
    const ids = await courseIds();
    if (ids.length) for (const c of await prisma.course.findMany({ where: { id: { in: ids } }, select: { team: { select: { branchId: true } } } })) if (c.team?.branchId) out.add(c.team.branchId);
  }
  return [...out];
}

/** Live announcements for this viewer that they haven't closed. Branch and plan are looked up only when an announcement targets them. */
export async function activeAnnouncementsFor(viewer: Viewer, now: Date = new Date()): Promise<ActiveAnnouncement[]> {
  const rows = await prisma.announcement.findMany({
    where: { archivedAt: null, startsAt: { lte: now }, endsAt: { gt: now }, dismissals: { none: { userId: viewer.user.id } } },
    orderBy: [{ kind: "desc" }, { startsAt: "desc" }],
    take: 20,
  });
  if (!rows.length) return [];
  let courseIds: Promise<string[]> | null = null;
  const courses = () => (courseIds ??= viewerCourseIds(viewer));
  const needBranch = rows.some((r) => r.branchIds.length);
  const needTier = rows.some((r) => r.tierKeys.length);
  const audience: Audience = {
    persona: viewer.persona,
    workspaceIds: [...new Set([...viewer.workspaces.map((w) => w.id), ...viewer.children.flatMap((c) => c.workspaces.map((w) => w.id))])],
    branchIds: needBranch ? await viewerBranchIds(viewer, courses) : [],
    tierKeys: needTier ? await tiersOf(await courses()) : [],
  };
  return rows
    .filter((r) => targetMatches({ personas: r.personas, workspaceIds: r.workspaceIds, branchIds: r.branchIds, tierKeys: r.tierKeys }, audience))
    .map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, linkUrl: r.linkUrl, dismissible: dismissibleFor(r.kind, r.dismissible), endsAt: r.endsAt.toISOString() }));
}

/**
 * Roughly how many people and workspaces the targets reach today: staff,
 * learners and guardians of the matching workspaces, plus Nexa admins when
 * no workspace target is set. Branch targets count the whole workspace.
 */
export async function announcementReach(t: Targets): Promise<{ users: number; workspaces: number }> {
  const wsFilter = t.workspaceIds.length || t.branchIds.length || t.tierKeys.length;
  let workspaceIds: string[] | null = null;
  if (wsFilter) {
    let ids = t.workspaceIds.length ? t.workspaceIds : (await prisma.workspace.findMany({ select: { id: true } })).map((w) => w.id);
    if (t.branchIds.length) {
      const withBranch = new Set((await prisma.branch.findMany({ where: { id: { in: t.branchIds } }, select: { workspaceId: true } })).map((b) => b.workspaceId));
      ids = ids.filter((id) => withBranch.has(id));
    }
    if (t.tierKeys.length && ids.length) {
      const courses = await prisma.course.findMany({ where: { workspaceId: { in: ids } }, select: { id: true, workspaceId: true } });
      const services = await prisma.courseService.findMany({ where: { courseId: { in: courses.map((c) => c.id) }, enabled: true }, select: { courseId: true, serviceKey: true } });
      const keys = new Map<string, string[]>(courses.map((c) => [c.id, []]));
      for (const s of services) keys.get(s.courseId)?.push(s.serviceKey);
      const hit = new Set(courses.filter((c) => t.tierKeys.includes(derivedTier(keys.get(c.id) ?? []))).map((c) => c.workspaceId));
      ids = ids.filter((id) => hit.has(id));
    }
    workspaceIds = ids;
  }
  const wsWhere = workspaceIds ? { workspaceId: { in: workspaceIds } } : {};
  const want = (p: string) => t.personas.length === 0 || t.personas.includes(p);
  const users = new Set<string>();
  if (want("staff")) for (const m of await prisma.membership.findMany({ where: { status: "ACTIVE", ...wsWhere }, select: { userId: true }, distinct: ["userId"] })) users.add(m.userId);
  let learnerUserIds: string[] = [];
  if (want("learner") || want("guardian")) learnerUserIds = (await prisma.learner.findMany({ where: { status: "ACTIVE", ...wsWhere }, select: { userId: true }, distinct: ["userId"] })).map((l) => l.userId);
  if (want("learner")) for (const id of learnerUserIds) users.add(id);
  if (want("guardian") && learnerUserIds.length) {
    for (const g of await prisma.guardianship.findMany({ where: { status: "ACTIVE", studentUserId: { in: learnerUserIds } }, select: { guardianUserId: true }, distinct: ["guardianUserId"] })) users.add(g.guardianUserId);
  }
  if (want("admin") && !wsFilter) for (const a of await prisma.user.findMany({ where: { platformRole: "NEXA_ADMIN", deletedAt: null }, select: { id: true } })) users.add(a.id);
  const workspaces = workspaceIds ? workspaceIds.length : await prisma.workspace.count();
  return { users: users.size, workspaces };
}
