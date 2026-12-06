/**
 * Retention rules (docs/revamp/contracts/admin.md 8.13): how many rows each
 * rule would delete now, and the housekeeping run that deletes them. Rules
 * ship disabled; only an enabled rule deletes. Rows tied to an account or
 * workspace under an active legal hold are skipped. Financial records are
 * never touched by a rule. Server only.
 */

import "server-only";

import { heldIds } from "@/features/users/privacy";
import { prisma } from "@/lib/db";

import { RETENTION_TYPES, retentionType } from "./privacy-core";

const DAY_MS = 86_400_000;
/** Rows per delete statement, and statements per rule per run, so one run stays short. */
const BATCH = 2_000;
const MAX_BATCHES = 10;

type Held = { userIds: string[]; workspaceIds: string[] };

/** For one data type: count the rows older than the cutoff, and delete one batch of them. */
type Runner = { count(cutoff: Date, held: Held): Promise<number>; deleteBatch(cutoff: Date, held: Held): Promise<number> };

const notUser = (held: Held) => (held.userIds.length ? { NOT: { userId: { in: held.userIds } } } : {});

async function byIds<T extends { id: string }>(find: () => Promise<T[]>, del: (ids: string[]) => Promise<{ count: number }>): Promise<number> {
  const ids = (await find()).map((r) => r.id);
  return ids.length ? (await del(ids)).count : 0;
}

const RUNNERS: Record<string, Runner> = {
  auth_events: {
    count: (c, h) => prisma.authEvent.count({ where: { createdAt: { lt: c }, ...notUser(h) } }),
    deleteBatch: (c, h) => byIds(() => prisma.authEvent.findMany({ where: { createdAt: { lt: c }, ...notUser(h) }, select: { id: true }, take: BATCH }), (ids) => prisma.authEvent.deleteMany({ where: { id: { in: ids } } })),
  },
  rate_limits: {
    count: (c) => prisma.rateLimit.count({ where: { lastRequest: { lt: BigInt(c.getTime()) } } }),
    deleteBatch: (c) => byIds(() => prisma.rateLimit.findMany({ where: { lastRequest: { lt: BigInt(c.getTime()) } }, select: { id: true }, take: BATCH }), (ids) => prisma.rateLimit.deleteMany({ where: { id: { in: ids } } })),
  },
  sessions_expired: {
    count: (c, h) => prisma.session.count({ where: { expiresAt: { lt: c }, ...notUser(h) } }),
    deleteBatch: (c, h) => byIds(() => prisma.session.findMany({ where: { expiresAt: { lt: c }, ...notUser(h) }, select: { id: true }, take: BATCH }), (ids) => prisma.session.deleteMany({ where: { id: { in: ids } } })),
  },
  outbound_email: {
    count: (c, h) => prisma.outboundEmail.count({ where: outboundWhere(c, h) }),
    deleteBatch: (c, h) => byIds(() => prisma.outboundEmail.findMany({ where: outboundWhere(c, h), select: { id: true }, take: BATCH }), (ids) => prisma.outboundEmail.deleteMany({ where: { id: { in: ids } } })),
  },
  job_runs: {
    count: (c) => prisma.jobRun.count({ where: { startedAt: { lt: c } } }),
    deleteBatch: (c) => byIds(() => prisma.jobRun.findMany({ where: { startedAt: { lt: c } }, select: { id: true }, take: BATCH }), (ids) => prisma.jobRun.deleteMany({ where: { id: { in: ids } } })),
  },
  webhook_deliveries: {
    count: (c, h) => prisma.webhookDelivery.count({ where: deliveryWhere(c, h) }),
    deleteBatch: (c, h) => byIds(() => prisma.webhookDelivery.findMany({ where: deliveryWhere(c, h), select: { id: true }, take: BATCH }), (ids) => prisma.webhookDelivery.deleteMany({ where: { id: { in: ids } } })),
  },
  payment_events: {
    count: (c) => prisma.paymentEvent.count({ where: { receivedAt: { lt: c } } }),
    deleteBatch: (c) => byIds(() => prisma.paymentEvent.findMany({ where: { receivedAt: { lt: c } }, select: { id: true }, take: BATCH }), (ids) => prisma.paymentEvent.deleteMany({ where: { id: { in: ids } } })),
  },
  activity_log: {
    count: (c, h) => prisma.activityLog.count({ where: { createdAt: { lt: c }, ...notUser(h) } }),
    deleteBatch: (c, h) => byIds(() => prisma.activityLog.findMany({ where: { createdAt: { lt: c }, ...notUser(h) }, select: { id: true }, take: BATCH }), (ids) => prisma.activityLog.deleteMany({ where: { id: { in: ids } } })),
  },
  study_chats_left: {
    count: async (c, h) => (await leftChats(c, h, 100_000)).length,
    deleteBatch: (c, h) => byIds(() => leftChats(c, h, BATCH), (ids) => prisma.studyChat.deleteMany({ where: { id: { in: ids } } })),
  },
  audit_log: {
    count: (c, h) => prisma.auditLog.count({ where: auditWhere(c, h) }),
    deleteBatch: (c, h) => byIds(() => prisma.auditLog.findMany({ where: auditWhere(c, h), select: { id: true }, take: BATCH }), (ids) => prisma.auditLog.deleteMany({ where: { id: { in: ids } } })),
  },
};

/** A delivery belongs to a workspace through its endpoint; it has no workspaceId of its own. */
function deliveryWhere(c: Date, h: Held) {
  return { createdAt: { lt: c }, ...(h.workspaceIds.length ? { endpoint: { workspaceId: { notIn: h.workspaceIds } } } : {}) };
}

function outboundWhere(c: Date, h: Held) {
  const not = [
    ...(h.userIds.length ? [{ userId: { in: h.userIds } }] : []),
    ...(h.workspaceIds.length ? [{ workspaceId: { in: h.workspaceIds } }] : []),
  ];
  return { status: { in: ["SENT", "SUPPRESSED"] as ("SENT" | "SUPPRESSED")[] }, createdAt: { lt: c }, ...(not.length ? { NOT: { OR: not } } : {}) };
}

function auditWhere(c: Date, h: Held) {
  const not = [
    ...(h.userIds.length ? [{ actorUserId: { in: h.userIds } }, { targetId: { in: h.userIds } }] : []),
    ...(h.workspaceIds.length ? [{ workspaceId: { in: h.workspaceIds } }] : []),
  ];
  return { at: { lt: c }, ...(not.length ? { NOT: { OR: not } } : {}) };
}

/** Chats untouched since the cutoff whose student is no longer an active learner in that workspace. */
async function leftChats(c: Date, h: Held, take: number): Promise<{ id: string }[]> {
  const chats = await prisma.studyChat.findMany({
    where: { updatedAt: { lt: c }, ...(h.userIds.length ? { NOT: { studentUserId: { in: h.userIds } } } : {}), ...(h.workspaceIds.length ? { workspaceId: { notIn: h.workspaceIds } } : {}) },
    select: { id: true, studentUserId: true, workspaceId: true },
    take: take * 2,
  });
  if (!chats.length) return [];
  const active = await prisma.learner.findMany({
    where: { status: "ACTIVE", userId: { in: [...new Set(chats.map((x) => x.studentUserId))] } },
    select: { userId: true, workspaceId: true },
  });
  const stays = new Set(active.map((a) => `${a.workspaceId}:${a.userId}`));
  return chats.filter((x) => !stays.has(`${x.workspaceId}:${x.studentUserId}`)).slice(0, take);
}

export type RetentionRuleRow = { dataType: string; label: string; keepDays: number; minimumDays: number; defaultDays: number; note: string | null; enabled: boolean; updatedAt: string | null; dueNow: number };

/** Every rule, with its stored setting or the default, and how many rows a run would delete now. */
export async function retentionRules(now: Date = new Date()): Promise<RetentionRuleRow[]> {
  const [rows, held] = await Promise.all([prisma.retentionRule.findMany(), heldIds()]);
  const by = new Map(rows.map((r) => [r.dataType, r]));
  return Promise.all(RETENTION_TYPES.map(async (t) => {
    const r = by.get(t.dataType);
    const keepDays = r?.keepDays ?? t.defaultDays;
    return {
      dataType: t.dataType, label: t.label, keepDays, minimumDays: t.minimumDays, defaultDays: t.defaultDays, note: t.note ?? null,
      enabled: r?.enabled ?? false, updatedAt: r?.updatedAt.toISOString() ?? null,
      dueNow: await RUNNERS[t.dataType].count(new Date(now.getTime() - keepDays * DAY_MS), held),
    };
  }));
}

/** The housekeeping step: runs every enabled rule in batches. Returns rows deleted per rule. */
export async function runRetention(now: Date = new Date()): Promise<Record<string, number>> {
  const rules = await prisma.retentionRule.findMany({ where: { enabled: true } });
  if (!rules.length) return {};
  const held = await heldIds();
  const out: Record<string, number> = {};
  for (const r of rules) {
    const t = retentionType(r.dataType);
    if (!t) continue;
    const keepDays = Math.max(r.keepDays, t.minimumDays);
    const cutoff = new Date(now.getTime() - keepDays * DAY_MS);
    let total = 0;
    try {
      for (let i = 0; i < MAX_BATCHES; i++) {
        const n = await RUNNERS[r.dataType].deleteBatch(cutoff, held);
        total += n;
        if (n < BATCH) break;
      }
    } catch (e) {
      console.error(`[retention] ${r.dataType}:`, (e as Error).message);
    }
    out[r.dataType] = total;
  }
  return out;
}
