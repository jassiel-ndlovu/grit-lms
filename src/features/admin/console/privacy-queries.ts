/**
 * Privacy and support, read side (docs/revamp/contracts/admin.md 8.12 to
 * 8.14): data requests, retention rules, legal holds, the support queue and
 * its timers, canned replies. Server only. Every query needs admin.console;
 * `...For` variants feed the CSV route.
 */

import "server-only";

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";

import { requireAdmin } from "./client";
import { AdminError, decodeCursor, pageLimit, pageOf } from "./core";
import { daysLeft, percentile, supportTimers, type DataRequestStatus } from "./privacy-core";
import { retentionRules } from "./retention";

type Person = { id: string; name: string; email: string } | null;

async function people(ids: (string | null | undefined)[]): Promise<Map<string, NonNullable<Person>>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map();
  return new Map((await prisma.user.findMany({ where: { id: { in: want } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u]));
}

function dateOr(s: string | undefined, label: string): Date | undefined {
  if (!s) return undefined;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new AdminError("INVALID", `${label} must be a date`);
  return d;
}

const OPEN: DataRequestStatus[] = ["RECEIVED", "VERIFYING", "IN_PROGRESS"];

/* ------------------------------------------------------------------------- */
/* 8.12 Data requests                                                        */
/* ------------------------------------------------------------------------- */

export type DataRequestRow = {
  id: string; kind: "EXPORT" | "DELETION"; via: "SELF" | "SUPPORT" | "EMAIL"; status: DataRequestStatus;
  user: Person; assignedTo: Person; receivedAt: string; dueAt: string; daysLeft: number;
  verifiedAt: string | null; verifiedBy: Person; verifiedHow: string | null; completedAt: string | null; completion: unknown;
  refusedReason: string | null; supportQueryId: string | null; onLegalHold: boolean;
};
export type DataRequestFilter = { status?: DataRequestStatus; kind?: "EXPORT" | "DELETION"; overdue?: boolean; assignedToId?: string; userId?: string; cursor?: string; limit?: number };

/** Newest first. `overdue` keeps open requests past their due date. */
export async function dataRequestsFor(f: DataRequestFilter, opts: { max?: number } = {}, now: Date = new Date()) {
  const take = opts.max ?? pageLimit(f.limit);
  const c = decodeCursor(f.cursor);
  const rows = await prisma.dataRequest.findMany({
    where: {
      ...(f.status ? { status: f.status } : {}),
      ...(f.kind ? { kind: f.kind } : {}),
      ...(f.overdue ? { status: { in: OPEN }, dueAt: { lt: now } } : {}),
      ...(f.assignedToId ? { assignedToId: f.assignedToId } : {}),
      ...(f.userId ? { userId: f.userId } : {}),
      ...(c ? { OR: [{ receivedAt: { lt: c.at } }, { receivedAt: c.at, id: { lt: c.id } }] } : {}),
    },
    orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
    take: take + 1,
  });
  const page = pageOf(rows, take, (r) => r.receivedAt);
  const [who, holds] = await Promise.all([
    people(page.rows.flatMap((r) => [r.userId, r.assignedToId, r.verifiedById])),
    prisma.legalHold.findMany({ where: { releasedAt: null, userId: { in: page.rows.map((r) => r.userId) } }, select: { userId: true } }),
  ]);
  const held = new Set(holds.map((h) => h.userId));
  return {
    nextCursor: page.nextCursor,
    rows: page.rows.map((r): DataRequestRow => ({
      id: r.id, kind: r.kind, via: r.via, status: r.status, user: who.get(r.userId) ?? null, assignedTo: (r.assignedToId && who.get(r.assignedToId)) || null,
      receivedAt: r.receivedAt.toISOString(), dueAt: r.dueAt.toISOString(), daysLeft: daysLeft(r.dueAt, now),
      verifiedAt: r.verifiedAt?.toISOString() ?? null, verifiedBy: (r.verifiedById && who.get(r.verifiedById)) || null, verifiedHow: r.verifiedHow,
      completedAt: r.completedAt?.toISOString() ?? null, completion: r.completion, refusedReason: r.refusedReason, supportQueryId: r.supportQueryId,
      onLegalHold: held.has(r.userId),
    })),
  };
}

export async function adminListDataRequests(f: DataRequestFilter = {}) {
  await requireAdmin();
  return dataRequestsFor(f);
}

/* ------------------------------------------------------------------------- */
/* 8.13 Retention and legal holds                                            */
/* ------------------------------------------------------------------------- */

export async function adminListRetentionRules() {
  await requireAdmin();
  return retentionRules();
}

export type LegalHoldRow = {
  id: string; user: Person; workspace: { id: string; name: string; slug: string } | null; reason: string;
  createdBy: Person; createdAt: string; active: boolean; releasedAt: string | null; releasedBy: Person; releaseReason: string | null;
};

export async function adminListLegalHolds(f: { active?: boolean; userId?: string; workspaceId?: string; cursor?: string; limit?: number } = {}) {
  await requireAdmin();
  const take = pageLimit(f.limit);
  const c = decodeCursor(f.cursor);
  const rows = await prisma.legalHold.findMany({
    where: {
      ...(f.active === true ? { releasedAt: null } : f.active === false ? { releasedAt: { not: null } } : {}),
      ...(f.userId ? { userId: f.userId } : {}),
      ...(f.workspaceId ? { workspaceId: f.workspaceId } : {}),
      ...(c ? { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
  });
  const page = pageOf(rows, take, (r) => r.createdAt);
  const [who, ws] = await Promise.all([
    people(page.rows.flatMap((r) => [r.userId, r.createdById, r.releasedById])),
    prisma.workspace.findMany({ where: { id: { in: page.rows.map((r) => r.workspaceId).filter((x): x is string => !!x) } }, select: { id: true, name: true, slug: true } }),
  ]);
  const wsBy = new Map(ws.map((w) => [w.id, w]));
  return {
    nextCursor: page.nextCursor,
    rows: page.rows.map((r): LegalHoldRow => ({
      id: r.id, user: (r.userId && who.get(r.userId)) || null, workspace: (r.workspaceId && wsBy.get(r.workspaceId)) || null, reason: r.reason,
      createdBy: who.get(r.createdById) ?? null, createdAt: r.createdAt.toISOString(), active: !r.releasedAt,
      releasedAt: r.releasedAt?.toISOString() ?? null, releasedBy: (r.releasedById && who.get(r.releasedById)) || null, releaseReason: r.releaseReason,
    })),
  };
}

/** Active holds on one account or workspace, for the 360 views. */
export async function activeHoldsOn(t: { userId?: string; workspaceId?: string }) {
  const rows = await prisma.legalHold.findMany({
    where: { releasedAt: null, ...(t.userId ? { userId: t.userId } : { workspaceId: t.workspaceId }) },
    orderBy: { createdAt: "desc" },
    select: { id: true, reason: true, createdAt: true },
  });
  return rows.map((r) => ({ id: r.id, reason: r.reason, createdAt: r.createdAt.toISOString() }));
}

/* ------------------------------------------------------------------------- */
/* 8.14 Support                                                              */
/* ------------------------------------------------------------------------- */

type Status = "OPEN" | "ANSWERED" | "CLOSED";
type Topic = "ACCOUNT" | "CLASSES" | "TESTS" | "PAYMENTS" | "SUBSCRIPTION" | "APP" | "OTHER";

export type SupportRow = {
  id: string; number: number; subject: string; kind: string; topic: Topic; route: "NEXA" | "WORKSPACE"; status: Status;
  workspace: { id: string; name: string } | null; requester: { userId: string | null; name: string; email: string; persona: string };
  assignedTo: Person; createdAt: string; lastActivityAt: string; firstStaffReplyAt: string | null; closedAt: string | null;
  firstReplyMinutes: number | null; resolveMinutes: number | null; breached: boolean;
};
export type SupportFilter = { status?: Status; topic?: Topic; route?: "NEXA" | "WORKSPACE"; assignedToId?: string | "none"; overdue?: boolean; cursor?: string; limit?: number };

const supportSelect = {
  id: true, number: true, subject: true, kind: true, topic: true, route: true, status: true, workspaceId: true,
  requesterUserId: true, requesterName: true, requesterEmail: true, requesterPersona: true, assignedToId: true,
  createdAt: true, lastActivityAt: true, firstStaffReplyAt: true, closedAt: true,
  workspace: { select: { id: true, name: true } },
} satisfies Prisma.SupportQuerySelect;
type SupportRec = Prisma.SupportQueryGetPayload<{ select: typeof supportSelect }>;

/** Queries from before the timers have no stamp: their first non-internal staff message stands in. */
async function firstReplies(rows: SupportRec[]): Promise<Map<string, Date>> {
  const missing = rows.filter((r) => !r.firstStaffReplyAt).map((r) => r.id);
  const out = new Map<string, Date>();
  for (const r of rows) if (r.firstStaffReplyAt) out.set(r.id, r.firstStaffReplyAt);
  if (!missing.length) return out;
  const msgs = await prisma.supportMessage.groupBy({ by: ["queryId"], where: { queryId: { in: missing }, fromStaff: true, internal: false }, _min: { createdAt: true } });
  for (const m of msgs) if (m._min.createdAt) out.set(m.queryId, m._min.createdAt);
  return out;
}

async function toSupportRows(rows: SupportRec[], now: Date): Promise<SupportRow[]> {
  const [first, who] = await Promise.all([firstReplies(rows), people(rows.map((r) => r.assignedToId))]);
  return rows.map((r) => {
    const reply = first.get(r.id) ?? null;
    const t = supportTimers({ createdAt: r.createdAt, firstStaffReplyAt: reply, closedAt: r.closedAt, status: r.status, timersFrom: null }, now);
    return {
      id: r.id, number: r.number, subject: r.subject, kind: r.kind, topic: r.topic, route: r.route, status: r.status, workspace: r.workspace,
      requester: { userId: r.requesterUserId, name: r.requesterName, email: r.requesterEmail, persona: r.requesterPersona },
      assignedTo: (r.assignedToId && who.get(r.assignedToId)) || null,
      createdAt: r.createdAt.toISOString(), lastActivityAt: r.lastActivityAt.toISOString(), firstStaffReplyAt: reply?.toISOString() ?? null, closedAt: r.closedAt?.toISOString() ?? null,
      ...t,
    };
  });
}

/**
 * Every query, Nexa's and workspaces', newest activity first. `overdue`
 * keeps breached ones; it filters the page it reads, so a page can be short.
 */
export async function supportQueueFor(f: SupportFilter, opts: { max?: number } = {}, now: Date = new Date()) {
  const take = opts.max ?? pageLimit(f.limit);
  const c = decodeCursor(f.cursor);
  const rows = await prisma.supportQuery.findMany({
    where: {
      ...(f.status ? { status: f.status } : {}),
      ...(f.topic ? { topic: f.topic } : {}),
      ...(f.route ? { route: f.route } : {}),
      ...(f.assignedToId === "none" ? { assignedToId: null } : f.assignedToId ? { assignedToId: f.assignedToId } : {}),
      ...(f.overdue ? { status: { not: "CLOSED" as const } } : {}),
      ...(c ? { OR: [{ lastActivityAt: { lt: c.at } }, { lastActivityAt: c.at, id: { lt: c.id } }] } : {}),
    },
    orderBy: [{ lastActivityAt: "desc" }, { id: "desc" }],
    take: take + 1,
    select: supportSelect,
  });
  const page = pageOf(rows, take, (r) => r.lastActivityAt);
  const out = await toSupportRows(page.rows, now);
  return { nextCursor: page.nextCursor, rows: f.overdue ? out.filter((r) => r.breached) : out };
}

export async function adminSupportQueue(f: SupportFilter = {}) {
  await requireAdmin();
  return supportQueueFor(f);
}

export type SupportMetricRow = { key: string; label: string; queries: number; medianFirstReplyMinutes: number | null; p90FirstReplyMinutes: number | null; medianResolveMinutes: number | null; breaches: number };

/** Timers for queries created in [from, to), grouped. Minutes are business minutes. At most 5,000 queries. */
export async function adminSupportMetrics(input: { from?: string; to?: string; groupBy?: "topic" | "route" | "assignee" }, now: Date = new Date()): Promise<SupportMetricRow[]> {
  await requireAdmin();
  const to = dateOr(input.to, "To") ?? now;
  const from = dateOr(input.from, "From") ?? new Date(to.getTime() - 30 * 86_400_000);
  const rows = await prisma.supportQuery.findMany({ where: { createdAt: { gte: from, lt: to } }, select: supportSelect, take: 5_000, orderBy: { createdAt: "desc" } });
  const list = await toSupportRows(rows, now);
  const by = input.groupBy ?? "topic";
  const groups = new Map<string, { label: string; rows: SupportRow[] }>();
  for (const r of list) {
    const key = by === "topic" ? r.topic : by === "route" ? r.route : r.assignedTo?.id ?? "none";
    const label = by === "assignee" ? r.assignedTo?.name ?? "Nobody" : key;
    const g = groups.get(key) ?? { label, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }
  return [...groups.entries()].map(([key, g]) => {
    const first = g.rows.map((r) => r.firstReplyMinutes).filter((x): x is number => x !== null);
    const resolve = g.rows.map((r) => r.resolveMinutes).filter((x): x is number => x !== null);
    return {
      key, label: g.label, queries: g.rows.length,
      medianFirstReplyMinutes: percentile(first, 50), p90FirstReplyMinutes: percentile(first, 90), medianResolveMinutes: percentile(resolve, 50),
      breaches: g.rows.filter((r) => r.breached).length,
    };
  }).sort((a, b) => b.queries - a.queries);
}

export type CannedReplyRow = { id: string; title: string; body: string; topic: Topic | null; createdBy: Person; updatedAt: string };

/** Live canned replies, by title. `q` searches title and body. */
export async function adminListCannedReplies(input: { topic?: Topic; q?: string } = {}): Promise<CannedReplyRow[]> {
  await requireAdmin();
  const q = input.q?.trim();
  const rows = await prisma.supportCannedReply.findMany({
    where: {
      archivedAt: null,
      ...(input.topic ? { OR: [{ topic: input.topic }, { topic: null }] } : {}),
      ...(q ? { AND: [{ OR: [{ title: { contains: q, mode: "insensitive" } }, { body: { contains: q, mode: "insensitive" } }] }] } : {}),
    },
    orderBy: { title: "asc" },
    take: 500,
  });
  const who = await people(rows.map((r) => r.createdById));
  return rows.map((r) => ({ id: r.id, title: r.title, body: r.body, topic: r.topic, createdBy: who.get(r.createdById) ?? null, updatedAt: r.updatedAt.toISOString() }));
}
