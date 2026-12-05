/**
 * The platform's AI cost for today (Johannesburg), and the alert when it
 * passes AdminSettings.dailyPlatformAlertUsd (docs/revamp/contracts/admin.md
 * 8.11). The alert goes to Sentry at error level, once a day; the console
 * home shows the figure. Run hourly by the billing job. Server only.
 */

import "server-only";

import * as Sentry from "@sentry/nextjs";

import { prisma } from "@/lib/db";

import { dayBounds, jhbDay } from "./books-core";

/** Today's AI cost in micro-USD: AI help runs, plus AI marking converted back from rand. */
export async function platformAiCostToday(now: Date = new Date()): Promise<{ day: string; microUsd: number }> {
  const day = jhbDay(now);
  const { start } = dayBounds(day);
  const [runs, marking, config] = await Promise.all([
    prisma.aiAssistRun.aggregate({ where: { createdAt: { gte: start } }, _sum: { costMicroUsd: true } }),
    prisma.usageRecord.aggregate({ where: { meter: "AI_MARKS", day: new Date(`${day}T00:00:00Z`) }, _sum: { providerCostMilliCents: true } }),
    prisma.billingConfig.findUnique({ where: { id: "singleton" }, select: { usdZarRate: true } }),
  ]);
  const rate = config?.usdZarRate ?? 18.5;
  const markingMicro = Math.round(((marking._sum.providerCostMilliCents ?? 0) / 1000 / 100 / rate) * 1_000_000);
  return { day, microUsd: (runs._sum.costMicroUsd ?? 0) + markingMicro };
}

/** Alerts once a day when today's cost passes the threshold. Returns whether it alerted now. */
export async function platformAiAlert(now: Date = new Date()): Promise<boolean> {
  const s = await prisma.adminSettings.findUnique({ where: { id: "singleton" }, select: { dailyPlatformAlertUsd: true, aiAlertSentOn: true } });
  if (!s?.dailyPlatformAlertUsd) return false;
  const { day, microUsd } = await platformAiCostToday(now);
  if (s.aiAlertSentOn === day || microUsd < s.dailyPlatformAlertUsd * 1_000_000) return false;
  const claimed = await prisma.adminSettings.updateMany({ where: { id: "singleton", OR: [{ aiAlertSentOn: null }, { aiAlertSentOn: { not: day } }] }, data: { aiAlertSentOn: day } });
  if (!claimed.count) return false;
  Sentry.captureMessage(`Platform AI cost today is $${(microUsd / 1_000_000).toFixed(2)}, over the $${s.dailyPlatformAlertUsd} alert`, { level: "error", tags: { job: "billing", alert: "ai-cost" } });
  return true;
}
