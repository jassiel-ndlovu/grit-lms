/**
 * Usage limits (design 03, sections 6 and 8).
 *
 *   assertCanAddLearners  a hard-stop ACTIVE_STUDENTS limit (the trial's
 *                         20, the owner's own, or Nexa's) blocks the learner
 *                         that would go over it. Called wherever enrolments open.
 *   capBlock, assertAiRoom  the same for any meter (AI marks, AI spend,
 *                         storage); which cap applies is ./cap-rules.ts.
 *   sendCapWarnings       the daily billing job emails owners once at 80%
 *                         and once at 100% of each limit per period.
 *
 * The workspace's own caps apply behind BILLING=1; a Nexa admin's cap
 * applies always (contracts/admin.md 8.3). Server only.
 */

import "server-only";

import type { Meter, Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";

import { aiSpendCents, blockingCap, effectiveCaps } from "./cap-rules";
import { queueBillingEmail } from "./emails";
import { BillingError, isBillingEnabled } from "./errors";

type Db = Prisma.TransactionClient | typeof prisma;

const WHAT: Record<string, string> = { ACTIVE_STUDENTS: "active students", AI_MARKS: "AI marks", STORAGE_MB: "storage (MB)", API_REQUESTS: "API requests", LIVE_ROOM_MINUTES: "live-room minutes", AI_SPEND_CENTS: "AI spend (rand cents)" };
const CAP_SELECT = { id: true, meter: true, limitQuantity: true, hardStop: true, source: true, until: true } as const;

async function activeLearnerIds(db: Db, workspaceId: string): Promise<Set<string>> {
  const rows = await db.enrollment.findMany({ where: { workspaceId, status: "ACTIVE", endedAt: null }, select: { learnerId: true }, distinct: ["learnerId"] });
  return new Set(rows.map((r) => r.learnerId));
}

/** Where this period's usage is counted from: the open billing period, the trial, or the last 30 days. */
export async function capWindowStart(db: Db, workspaceId: string, now: Date): Promise<Date> {
  const period = await db.billingPeriod.findFirst({ where: { workspaceId, start: { lte: now }, end: { gt: now } }, select: { start: true } });
  if (period) return period.start;
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { trialEndsAt: true } });
  if (ws?.trialEndsAt && ws.trialEndsAt > now) return new Date(ws.trialEndsAt.getTime() - 14 * 864e5);
  return new Date(now.getTime() - 30 * 864e5);
}

/** Usage of a meter since `from`. AI spend is in rand cents at today's console rate (contracts/admin.md 8.11). */
export async function meterUsed(db: Db, workspaceId: string, meter: Meter, from: Date): Promise<number> {
  if (meter === "ACTIVE_STUDENTS") return (await activeLearnerIds(db, workspaceId)).size;
  if (meter === "AI_SPEND_CENTS") {
    const [runs, marking, config] = await Promise.all([
      db.aiAssistRun.aggregate({ where: { workspaceId, createdAt: { gte: from } }, _sum: { costMicroUsd: true } }),
      db.usageRecord.aggregate({ where: { workspaceId, meter: "AI_MARKS", day: { gte: from } }, _sum: { providerCostMilliCents: true } }),
      db.billingConfig.findUnique({ where: { id: "singleton" }, select: { usdZarRate: true } }),
    ]);
    return aiSpendCents(runs._sum.costMicroUsd ?? 0, config?.usdZarRate ?? 18.5, marking._sum.providerCostMilliCents ?? 0);
  }
  return (await db.usageRecord.aggregate({ where: { workspaceId, meter, day: { gte: from } }, _sum: { quantity: true } }))._sum.quantity ?? 0;
}

/**
 * The hard-stop cap this use would break, or null. `adding` is how much the
 * use adds (learners, MB); 0 asks whether the meter is already at its limit.
 */
export async function capBlock(db: Db, workspaceId: string, meter: Meter, opts: { now?: Date; adding?: number } = {}) {
  const now = opts.now ?? new Date();
  const rows = await db.usageCap.findMany({ where: { workspaceId, meter }, select: CAP_SELECT });
  const cap = blockingCap(rows, meter, now, isBillingEnabled());
  if (!cap) return null;
  const used = await meterUsed(db, workspaceId, meter, await capWindowStart(db, workspaceId, now));
  const adding = opts.adding ?? 0;
  const over = adding > 0 ? used + adding > cap.limitQuantity : used >= cap.limitQuantity;
  return over ? { cap, used } : null;
}

/** Throws when the workspace is at a hard-stop AI limit (AI marks for marking, AI spend for both). */
export async function assertAiRoom(db: Db, workspaceId: string, meters: Meter[] = ["AI_SPEND_CENTS"], now: Date = new Date()) {
  for (const m of meters) {
    if (await capBlock(db, workspaceId, m, { now })) throw new BillingError("FORBIDDEN", m === "AI_MARKS" ? "This workspace has used its AI marks for this period" : "This workspace has reached its AI spending limit for this period");
  }
}

/** Throws TRIAL_CAP_REACHED (or FORBIDDEN for an owner's or Nexa's limit) when `learnerIds` would take the workspace over a hard-stop student limit. */
export async function assertCanAddLearners(db: Db, workspaceId: string, learnerIds: string[]) {
  if (learnerIds.length === 0) return;
  const rows = await db.usageCap.findMany({ where: { workspaceId, meter: "ACTIVE_STUDENTS" }, select: CAP_SELECT });
  const cap = blockingCap(rows, "ACTIVE_STUDENTS", new Date(), isBillingEnabled());
  if (!cap) return;
  const active = await activeLearnerIds(db, workspaceId);
  const after = active.size + new Set(learnerIds.filter((id) => !active.has(id))).size;
  if (after > cap.limitQuantity) {
    throw cap.source === "TRIAL"
      ? new BillingError("TRIAL_CAP_REACHED", `The trial allows ${cap.limitQuantity} students. Pay for your first 30 days to add more.`)
      : cap.source === "ADMIN"
        ? new BillingError("FORBIDDEN", "This workspace has reached its student limit")
        : new BillingError("FORBIDDEN", `Your organisation's limit is ${cap.limitQuantity} active students. Raise it in Billing to add more.`);
  }
}

/** Once per period and level per cap that applies. Returns how many warnings were queued. */
export async function sendCapWarnings(now: Date = new Date()): Promise<number> {
  if (!isBillingEnabled()) return 0;
  const caps = await prisma.usageCap.findMany({ select: { ...CAP_SELECT, workspaceId: true, notifiedLevel: true, notifiedPeriodStart: true, workspace: { select: { name: true, billingState: true, trialEndsAt: true } } } });
  const byWs = new Map<string, typeof caps>();
  for (const c of caps) byWs.set(c.workspaceId, [...(byWs.get(c.workspaceId) ?? []), c]);
  let sent = 0;
  for (const [workspaceId, rows] of byWs) {
    const live = [...new Set(rows.map((r) => r.meter))].flatMap((m) => effectiveCaps(rows, m, now));
    for (const c of live) {
      if (c.limitQuantity <= 0) continue;
      const windowStart = await capWindowStart(prisma, workspaceId, now);
      const level = c.notifiedPeriodStart && c.notifiedPeriodStart.getTime() === windowStart.getTime() ? c.notifiedLevel : 0;
      const used = await meterUsed(prisma, workspaceId, c.meter, windowStart);
      const pct = (used / c.limitQuantity) * 100;
      const due = pct >= 100 && level < 100 ? 100 : pct >= 80 && level < 80 ? 80 : 0;
      if (!due) continue;
      await prisma.$transaction(async (tx) => {
        await tx.usageCap.update({ where: { id: c.id }, data: { notifiedLevel: due, notifiedPeriodStart: windowStart } });
        await queueBillingEmail(tx, {
          workspaceId, template: "cap-warning", event: `${c.id}:${windowStart.toISOString().slice(0, 10)}:${due}`,
          data: { workspaceName: c.workspace.name, what: WHAT[c.meter] ?? c.meter, used, limit: c.limitQuantity, level: due as 80 | 100, hardStop: c.hardStop, trial: c.source === "TRIAL" },
        });
      }, { timeout: 30_000 });
      sent++;
    }
  }
  return sent;
}
