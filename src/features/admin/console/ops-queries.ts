/**
 * Admin console platform operations, read side (docs/revamp/contracts/admin.md 5).
 * Server only. Every query needs admin.console; `...For` variants take a
 * `max` so the CSV route can reuse them.
 */

import "server-only";

import type { Prisma } from "@/generated/prisma";
import { ADDONS, dbStatus, SERVICES } from "@/features/billing/catalogue";
import { prisma } from "@/lib/db";
import { JOBS, type JobName } from "@/lib/jobs/registry";

import { requireAdmin } from "./client";
import { decodeCursor, pageLimit, pageOf } from "./core";

const DAY = 24 * 60 * 60 * 1000;

/* ------------------------------------------------------------------------- */
/* Service catalogue drift                                                   */
/* ------------------------------------------------------------------------- */

export type DriftRow = {
  key: string;
  code: { name: string; kind: string; tier: string; status: string; meter: string | null } | null;
  db: { name: string; kind: string; tier: string; status: string; meter: string | null } | null;
  differs: string[];
};

/** Rows where src/features/billing/catalogue.ts and the Service table disagree. Fix: `npx tsx scripts/seed-billing.ts`. */
export async function adminServiceDrift(): Promise<{ items: DriftRow[]; fix: string }> {
  await requireAdmin("read");
  const code = new Map<string, NonNullable<DriftRow["code"]>>();
  for (const s of Object.values(SERVICES)) code.set(s.key, { name: s.name, kind: s.kind === "basic" ? "BASIC" : "PREMIUM", tier: s.tier, status: dbStatus(s.status), meter: s.meter });
  for (const a of Object.values(ADDONS)) code.set(a.key, { name: a.name, kind: "ADDON", tier: "CORE", status: dbStatus(a.status), meter: a.meter });
  const rows = await prisma.service.findMany({ select: { key: true, name: true, kind: true, tier: true, status: true, meter: true } });
  const db = new Map(rows.map((r) => [r.key, { name: r.name, kind: r.kind, tier: r.tier, status: r.status, meter: r.meter }]));
  const items: DriftRow[] = [];
  for (const key of [...new Set([...code.keys(), ...db.keys()])].sort()) {
    const c = code.get(key) ?? null;
    const d = db.get(key) ?? null;
    const differs = !c ? ["missing in code"] : !d ? ["missing in database"] : (Object.keys(c) as Array<keyof typeof c>).filter((k) => c[k] !== d[k]);
    if (differs.length) items.push({ key, code: c, db: d, differs });
  }
  return { items, fix: "npx tsx scripts/seed-billing.ts" };
}

/* ------------------------------------------------------------------------- */
/* Email queue                                                               */
/* ------------------------------------------------------------------------- */

export type EmailFilter = { status?: "QUEUED" | "SENDING" | "SENT" | "FAILED" | "SUPPRESSED"; to?: string; template?: string; workspaceId?: string; from?: string; until?: string };
export type EmailRow = { id: string; at: string; to: string; template: string; category: string; priority: string; status: string; attempts: number; nextAttemptAt: string; sentAt: string | null; lastError: string | null; workspaceId: string | null; userId: string | null };

function emailWhere(f: EmailFilter): Prisma.OutboundEmailWhereInput {
  return {
    ...(f.status ? { status: f.status } : {}),
    ...(f.to ? { toEmail: { contains: f.to.trim().toLowerCase(), mode: "insensitive" } } : {}),
    ...(f.template ? { template: f.template } : {}),
    ...(f.workspaceId ? { workspaceId: f.workspaceId } : {}),
    ...(f.from || f.until ? { createdAt: { ...(f.from ? { gte: new Date(f.from) } : {}), ...(f.until ? { lt: new Date(f.until) } : {}) } } : {}),
  };
}

/** Never returns `data`: it can hold sealed links. */
export async function listEmailsFor(f: EmailFilter & { cursor?: string; limit?: number }, opts: { max?: number } = {}) {
  const take = opts.max ?? pageLimit(f.limit);
  const c = decodeCursor(f.cursor);
  const rows = await prisma.outboundEmail.findMany({
    where: { AND: [emailWhere(f), c ? { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] } : {}] },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    select: { id: true, createdAt: true, toEmail: true, template: true, category: true, priority: true, status: true, attempts: true, nextAttemptAt: true, sentAt: true, lastError: true, workspaceId: true, userId: true },
  });
  const page = pageOf(rows, take, (r) => r.createdAt);
  return { nextCursor: page.nextCursor, rows: page.rows.map((r): EmailRow => ({
    id: r.id, at: r.createdAt.toISOString(), to: r.toEmail, template: r.template, category: r.category, priority: r.priority, status: r.status, attempts: r.attempts,
    nextAttemptAt: r.nextAttemptAt.toISOString(), sentAt: r.sentAt?.toISOString() ?? null, lastError: r.lastError, workspaceId: r.workspaceId, userId: r.userId,
  })) };
}

export async function adminListEmails(f: EmailFilter & { cursor?: string; limit?: number }) {
  await requireAdmin("read");
  return listEmailsFor(f);
}

/** Counts per status in the last 24 hours, and the oldest still queued. */
export async function adminEmailHealth(now: Date = new Date()) {
  await requireAdmin("read");
  const since = new Date(now.getTime() - DAY);
  const [byStatus, oldest] = await Promise.all([
    prisma.outboundEmail.groupBy({ by: ["status"], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.outboundEmail.findFirst({ where: { status: "QUEUED" }, orderBy: { nextAttemptAt: "asc" }, select: { nextAttemptAt: true } }),
  ]);
  return {
    last24h: Object.fromEntries(byStatus.map((b) => [b.status, b._count._all])) as Partial<Record<EmailRow["status"], number>>,
    oldestQueuedAt: oldest?.nextAttemptAt.toISOString() ?? null,
  };
}

/* ------------------------------------------------------------------------- */
/* Jobs                                                                      */
/* ------------------------------------------------------------------------- */

export type JobHealthRow = { job: JobName; path: string; schedule: string; staleAfterMinutes: number; lastRunAt: string | null; lastOkAt: string | null; lastError: string | null; failures24h: number; runs24h: number; stale: boolean };

export async function adminJobHealth(now: Date = new Date()): Promise<JobHealthRow[]> {
  await requireAdmin("read");
  const since = new Date(now.getTime() - DAY);
  return Promise.all(Object.values(JOBS).map(async (j) => {
    const [last, lastOk, lastFail, failures24h, runs24h] = await Promise.all([
      prisma.jobRun.findFirst({ where: { job: j.name }, orderBy: { startedAt: "desc" }, select: { startedAt: true } }),
      prisma.jobRun.findFirst({ where: { job: j.name, ok: true }, orderBy: { startedAt: "desc" }, select: { startedAt: true } }),
      prisma.jobRun.findFirst({ where: { job: j.name, ok: false }, orderBy: { startedAt: "desc" }, select: { error: true } }),
      prisma.jobRun.count({ where: { job: j.name, ok: false, startedAt: { gte: since } } }),
      prisma.jobRun.count({ where: { job: j.name, startedAt: { gte: since } } }),
    ]);
    const stale = !lastOk || now.getTime() - lastOk.startedAt.getTime() > j.staleAfterMinutes * 60_000;
    return {
      job: j.name, path: j.path, schedule: j.schedule, staleAfterMinutes: j.staleAfterMinutes,
      lastRunAt: last?.startedAt.toISOString() ?? null, lastOkAt: lastOk?.startedAt.toISOString() ?? null, lastError: lastFail?.error ?? null,
      failures24h, runs24h, stale,
    };
  }));
}

export type JobRunRow = { id: string; job: string; trigger: string; startedAt: string; finishedAt: string | null; ok: boolean | null; error: string | null; result: unknown };

export async function listJobRunsFor(f: { job?: string; ok?: boolean; cursor?: string; limit?: number }, opts: { max?: number } = {}) {
  const take = opts.max ?? pageLimit(f.limit);
  const c = decodeCursor(f.cursor);
  const rows = await prisma.jobRun.findMany({
    where: { ...(f.job ? { job: f.job } : {}), ...(f.ok !== undefined ? { ok: f.ok } : {}), ...(c ? { OR: [{ startedAt: { lt: c.at } }, { startedAt: c.at, id: { lt: c.id } }] } : {}) },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: take + 1,
  });
  const page = pageOf(rows, take, (r) => r.startedAt);
  return { nextCursor: page.nextCursor, rows: page.rows.map((r): JobRunRow => ({
    id: r.id, job: r.job, trigger: r.trigger, startedAt: r.startedAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null, ok: r.ok, error: r.error, result: r.result,
  })) };
}

export async function adminListJobRuns(f: { job?: string; ok?: boolean; cursor?: string; limit?: number }) {
  await requireAdmin("read");
  return listJobRunsFor(f);
}

/* ------------------------------------------------------------------------- */
/* Webhook deliveries (outgoing; incoming provider events are in money)      */
/* ------------------------------------------------------------------------- */

export type WebhookDeliveryRow = { id: string; at: string; event: string; status: string; attempts: number; nextAttemptAt: string; lastStatus: number | null; lastError: string | null; deliveredAt: string | null; endpoint: { id: string; url: string; active: boolean; disabledReason: string | null }; workspaceId: string };

export async function listWebhookDeliveriesFor(f: { status?: "PENDING" | "SENDING" | "SENT" | "FAILED"; workspaceId?: string; endpointId?: string; cursor?: string; limit?: number }, opts: { max?: number } = {}) {
  const take = opts.max ?? pageLimit(f.limit);
  const c = decodeCursor(f.cursor);
  const rows = await prisma.webhookDelivery.findMany({
    where: {
      ...(f.status ? { status: f.status } : {}),
      ...(f.endpointId ? { endpointId: f.endpointId } : {}),
      ...(f.workspaceId ? { endpoint: { workspaceId: f.workspaceId } } : {}),
      ...(c ? { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    select: { id: true, createdAt: true, event: true, status: true, attempts: true, nextAttemptAt: true, lastStatus: true, lastError: true, deliveredAt: true, endpoint: { select: { id: true, url: true, active: true, disabledReason: true, workspaceId: true } } },
  });
  const page = pageOf(rows, take, (r) => r.createdAt);
  return { nextCursor: page.nextCursor, rows: page.rows.map((r): WebhookDeliveryRow => ({
    id: r.id, at: r.createdAt.toISOString(), event: r.event, status: r.status, attempts: r.attempts, nextAttemptAt: r.nextAttemptAt.toISOString(),
    lastStatus: r.lastStatus, lastError: r.lastError, deliveredAt: r.deliveredAt?.toISOString() ?? null,
    endpoint: { id: r.endpoint.id, url: r.endpoint.url, active: r.endpoint.active, disabledReason: r.endpoint.disabledReason }, workspaceId: r.endpoint.workspaceId,
  })) };
}

export async function adminListWebhookDeliveries(f: Parameters<typeof listWebhookDeliveriesFor>[0]) {
  await requireAdmin("read");
  return listWebhookDeliveriesFor(f);
}

/* ------------------------------------------------------------------------- */
/* Rate limits (sign-in throttling rows)                                     */
/* ------------------------------------------------------------------------- */

export type RateLimitRow = { id: string; key: string; count: number; lastRequestAt: string };

/** Rows touched in the last `withinMinutes` (default 60), busiest first. */
export async function adminListRateLimits(f: { q?: string; withinMinutes?: number; limit?: number } = {}, now: Date = new Date()): Promise<RateLimitRow[]> {
  await requireAdmin("read");
  const since = BigInt(now.getTime() - (f.withinMinutes ?? 60) * 60_000);
  const rows = await prisma.rateLimit.findMany({
    where: { lastRequest: { gte: since }, ...(f.q ? { key: { contains: f.q } } : {}) },
    orderBy: { count: "desc" },
    take: pageLimit(f.limit),
  });
  return rows.map((r) => ({ id: r.id, key: r.key, count: r.count, lastRequestAt: new Date(Number(r.lastRequest)).toISOString() }));
}
