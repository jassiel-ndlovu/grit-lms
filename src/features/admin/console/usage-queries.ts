/**
 * Usage, read side (docs/revamp/contracts/admin.md 8.3, 8.4, 8.11): feature
 * flags, AI usage and cost, top AI spenders. Server only. Every query needs
 * admin.console; `...For` variants feed the CSV route.
 */

import "server-only";

import { Prisma } from "@/generated/prisma";
import { aiSpendCents, effectiveCaps } from "@/features/billing/cap-rules";
import { ADDONS, SERVICES } from "@/features/billing/catalogue";
import { flagDecision, type FlagWhy } from "@/features/billing/flags";
import { prisma } from "@/lib/db";

import { requireAdmin } from "./client";
import { AdminError, DAY_MS, decodeCursor, pageLimit, pageOf } from "./core";

/* ------------------------------------------------------------------------- */
/* 8.4 Feature flags                                                         */
/* ------------------------------------------------------------------------- */

export type FlagListRow = {
  key: string; killed: boolean; rolloutBps: number; note: string | null; workspaceOverrides: number;
  catalogueStatus: string | null; updatedAt: string | null;
  /** False for a catalogue key with no flag row yet: on everywhere. */
  exists: boolean;
};

/** Every flag, plus every catalogue key that has none yet (on everywhere until one is set). */
export async function adminListFlags(): Promise<FlagListRow[]> {
  await requireAdmin();
  const [flags, counts] = await Promise.all([
    prisma.featureFlag.findMany({ orderBy: { key: "asc" } }),
    prisma.featureFlagWorkspace.groupBy({ by: ["key"], _count: { _all: true } }),
  ]);
  const n = new Map(counts.map((c) => [c.key, c._count._all]));
  const status = (key: string): string | null =>
    (SERVICES as Record<string, { status: string }>)[key]?.status ?? (ADDONS as Record<string, { status: string }>)[key]?.status ?? null;
  const rows: FlagListRow[] = flags.map((f) => ({
    key: f.key, killed: f.killed, rolloutBps: f.rolloutBps, note: f.note, workspaceOverrides: n.get(f.key) ?? 0,
    catalogueStatus: status(f.key), updatedAt: f.updatedAt.toISOString(), exists: true,
  }));
  const have = new Set(flags.map((f) => f.key));
  for (const key of [...Object.keys(SERVICES), ...Object.keys(ADDONS)].sort()) {
    if (have.has(key)) continue;
    rows.push({ key, killed: false, rolloutBps: 10_000, note: null, workspaceOverrides: 0, catalogueStatus: status(key), updatedAt: null, exists: false });
  }
  return rows;
}

/** Whether a flag is on in each workspace, and why. Newest workspaces first. */
export async function adminFlagWorkspaces(input: { key: string; cursor?: string; limit?: number }) {
  await requireAdmin();
  const key = input.key.trim();
  if (!key) throw new AdminError("INVALID", "Give a flag key");
  const take = pageLimit(input.limit);
  const c = decodeCursor(input.cursor);
  const [flag, rows] = await Promise.all([
    prisma.featureFlag.findUnique({ where: { key }, select: { killed: true, rolloutBps: true } }),
    prisma.workspace.findMany({
      where: c ? { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] } : {},
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: take + 1,
      select: { id: true, name: true, createdAt: true },
    }),
  ]);
  const page = pageOf(rows, take, (r) => r.createdAt);
  const overrides = new Map((await prisma.featureFlagWorkspace.findMany({ where: { key, workspaceId: { in: page.rows.map((r) => r.id) } }, select: { workspaceId: true, enabled: true, reason: true } })).map((o) => [o.workspaceId, o]));
  return {
    nextCursor: page.nextCursor,
    rows: page.rows.map((w) => {
      const o = overrides.get(w.id);
      const d = flagDecision(flag, o?.enabled ?? null, key, w.id);
      return { workspaceId: w.id, name: w.name, on: d.on, why: (d.why === "none" ? "rollout" : d.why) as Exclude<FlagWhy, "none">, overrideReason: o?.reason ?? null };
    }),
  };
}

/* ------------------------------------------------------------------------- */
/* 8.11 AI usage and cost                                                    */
/* ------------------------------------------------------------------------- */

export type AiGroupBy = "workspace" | "feature" | "model" | "day";
export type AiUsageRow = { key: string; label: string; runs: number; inputTokens: number; outputTokens: number; costMicroUsd: number; costCents: number; credits: number };

async function usdZarRate(): Promise<number> {
  return (await prisma.billingConfig.findUnique({ where: { id: "singleton" }, select: { usdZarRate: true } }))?.usdZarRate ?? 18.5;
}

function range(from?: string, to?: string) {
  const end = to ? new Date(to) : new Date();
  const start = from ? new Date(from) : new Date(end.getTime() - 30 * DAY_MS);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) throw new AdminError("INVALID", "Give a valid from and to");
  if (end.getTime() - start.getTime() > 366 * DAY_MS) throw new AdminError("INVALID", "At most a year at a time");
  return { start, end };
}

/**
 * AI use in a range, grouped. AI help runs carry tokens and USD cost; AI
 * marking is metered per day in rand, so its rows have no tokens and its
 * USD is converted back at today's rate. Days are Johannesburg days.
 */
export async function aiUsageFor(input: { from?: string; to?: string; groupBy?: AiGroupBy; workspaceId?: string }): Promise<AiUsageRow[]> {
  const { start, end } = range(input.from, input.to);
  const groupBy = input.groupBy ?? "workspace";
  const rate = await usdZarRate();
  const ws = input.workspaceId ? Prisma.sql`AND "workspaceId" = ${input.workspaceId}` : Prisma.empty;
  const assistKey = {
    workspace: Prisma.sql`"workspaceId"`,
    feature: Prisma.sql`'ai-assist:' || lower("feature"::text)`,
    model: Prisma.sql`"model"`,
    day: Prisma.sql`to_char(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Africa/Johannesburg', 'YYYY-MM-DD')`,
  }[groupBy];
  const markingKey = {
    workspace: Prisma.sql`"workspaceId"`,
    feature: Prisma.sql`'ai-marking'`,
    model: Prisma.sql`'ai-marking'`,
    day: Prisma.sql`to_char("day", 'YYYY-MM-DD')`,
  }[groupBy];
  const [assist, marking] = await Promise.all([
    prisma.$queryRaw<Array<{ key: string; runs: bigint; input: bigint | null; output: bigint | null; micro: bigint | null; credits: bigint | null }>>`
      SELECT ${assistKey} AS key, COUNT(*) AS runs, SUM("inputTokens") AS input, SUM("outputTokens") AS output, SUM("costMicroUsd") AS micro, SUM("credits") AS credits
      FROM "AiAssistRun" WHERE "createdAt" >= ${start} AND "createdAt" < ${end} ${ws} GROUP BY 1`,
    prisma.$queryRaw<Array<{ key: string; runs: bigint | null; milli: bigint | null }>>`
      SELECT ${markingKey} AS key, SUM("quantity") AS runs, SUM("providerCostMilliCents") AS milli
      FROM "UsageRecord" WHERE "meter" = 'AI_MARKS' AND "day" >= ${new Date(start.toISOString().slice(0, 10))} AND "day" < ${end} ${ws} GROUP BY 1`,
  ]);
  const out = new Map<string, AiUsageRow>();
  const row = (key: string) => {
    let r = out.get(key);
    if (!r) out.set(key, (r = { key, label: key, runs: 0, inputTokens: 0, outputTokens: 0, costMicroUsd: 0, costCents: 0, credits: 0 }));
    return r;
  };
  for (const a of assist) {
    const r = row(a.key);
    r.runs += Number(a.runs); r.inputTokens += Number(a.input ?? 0); r.outputTokens += Number(a.output ?? 0);
    r.costMicroUsd += Number(a.micro ?? 0); r.credits += Number(a.credits ?? 0);
    r.costCents += aiSpendCents(Number(a.micro ?? 0), rate, 0);
  }
  for (const m of marking) {
    const r = row(m.key);
    const milli = Number(m.milli ?? 0);
    r.runs += Number(m.runs ?? 0);
    r.costCents += aiSpendCents(0, rate, milli);
    r.costMicroUsd += Math.round((milli / 1000 / 100 / rate) * 1_000_000);
  }
  const rows = [...out.values()];
  if (groupBy === "workspace" && rows.length) {
    const names = new Map((await prisma.workspace.findMany({ where: { id: { in: rows.map((r) => r.key) } }, select: { id: true, name: true } })).map((w) => [w.id, w.name]));
    for (const r of rows) r.label = names.get(r.key) ?? r.key;
  }
  return rows.sort((a, b) => (groupBy === "day" ? a.key.localeCompare(b.key) : b.costCents - a.costCents));
}

export async function adminAiUsage(input: { from?: string; to?: string; groupBy?: AiGroupBy; workspaceId?: string } = {}) {
  await requireAdmin();
  return aiUsageFor(input);
}

/** The workspaces that spent most on AI in the last `days`, against their AI spend cap. */
export async function adminAiTopSpenders(input: { days?: number } = {}) {
  await requireAdmin();
  const days = Math.min(Math.max(Math.trunc(input.days ?? 30), 1), 366);
  const now = new Date();
  const top = (await aiUsageFor({ from: new Date(now.getTime() - days * DAY_MS).toISOString(), to: now.toISOString(), groupBy: "workspace" })).slice(0, 50);
  const caps = await prisma.usageCap.findMany({ where: { workspaceId: { in: top.map((t) => t.key) }, meter: "AI_SPEND_CENTS" }, select: { workspaceId: true, meter: true, limitQuantity: true, hardStop: true, source: true, until: true } });
  return top.map((t) => {
    const cap = effectiveCaps(caps.filter((c) => c.workspaceId === t.key), "AI_SPEND_CENTS", now).sort((a, b) => a.limitQuantity - b.limitQuantity)[0] ?? null;
    return {
      workspaceId: t.key, name: t.label, costCents: t.costCents, costMicroUsd: t.costMicroUsd,
      capCents: cap?.limitQuantity ?? null, percentOfCap: cap && cap.limitQuantity > 0 ? Math.round((t.costCents / cap.limitQuantity) * 100) : null,
    };
  });
}

export async function aiAlertSettings() {
  const [config, admin] = await Promise.all([
    prisma.billingConfig.findUnique({ where: { id: "singleton" }, select: { usdZarRate: true } }),
    prisma.adminSettings.findUnique({ where: { id: "singleton" }, select: { dailyPlatformAlertUsd: true, aiAlertSentOn: true } }),
  ]);
  return { usdZarRate: config?.usdZarRate ?? 18.5, dailyPlatformAlertUsd: admin?.dailyPlatformAlertUsd ?? null, lastAlertOn: admin?.aiAlertSentOn ?? null };
}

export async function adminGetAiAlertSettings() {
  await requireAdmin();
  return aiAlertSettings();
}
