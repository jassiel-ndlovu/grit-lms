"use server";

/**
 * Usage, write side (docs/revamp/contracts/admin.md 8.4, 8.11). Each takes a
 * reason, writes one AuditLog row and returns `auditId`.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { prisma } from "@/lib/db";

import { type Admin, audit, id, opsClient, pricingClient, reason, TX } from "./client";
import { AdminError } from "./core";
import { aiAlertSettings } from "./usage-queries";

const flagKey = z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9._-]*$/, "Lower-case letters, digits, dots, dashes");

function done<T>(r: T): T {
  revalidatePath("/dashboard/admin", "layout");
  return r;
}

const adminOf = (ctx: unknown) => (ctx as { admin: Admin }).admin;

/**
 * Sets a flag: the kill switch, the rollout share, a note. Creates the
 * flag on first use. No confirm: the kill switch must be quick.
 */
export const adminSetFlag = opsClient
  .schema(z.object({ key: flagKey, killed: z.boolean().optional(), rolloutBps: z.number().int().min(0).max(10_000).optional(), note: z.string().trim().max(500).nullable().optional(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      const row = await tx.featureFlag.findUnique({ where: { key: p.key }, select: { killed: true, rolloutBps: true, note: true } });
      const before = row ?? null;
      const after = {
        killed: p.killed ?? row?.killed ?? false,
        rolloutBps: p.rolloutBps ?? row?.rolloutBps ?? 10_000,
        note: p.note !== undefined ? (p.note || null) : (row?.note ?? null),
      };
      if (row && row.killed === after.killed && row.rolloutBps === after.rolloutBps && row.note === after.note) return { changed: false, auditId: null };
      await tx.featureFlag.upsert({ where: { key: p.key }, create: { key: p.key, ...after, updatedById: admin.userId }, update: { ...after, updatedById: admin.userId } });
      const auditId = await audit(tx, admin, { action: "admin.flag.set", targetType: "FeatureFlag", targetId: p.key, reason: p.reason, before, after });
      return { changed: true, auditId };
    }, TX));
  });

/** Forces a flag on or off for one workspace; `enabled: null` clears it. Creates the flag (on everywhere) if it has no row yet. */
export const adminSetWorkspaceFlag = opsClient
  .schema(z.object({ key: flagKey, workspaceId: id, enabled: z.boolean().nullable(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    return done(await prisma.$transaction(async (tx) => {
      if (!(await tx.workspace.count({ where: { id: p.workspaceId } }))) throw new AdminError("NOT_FOUND", "No such workspace");
      const k = { key_workspaceId: { key: p.key, workspaceId: p.workspaceId } };
      const cur = await tx.featureFlagWorkspace.findUnique({ where: k, select: { enabled: true } });
      if ((cur?.enabled ?? null) === p.enabled) return { changed: false, auditId: null };
      if (p.enabled === null) {
        await tx.featureFlagWorkspace.delete({ where: k });
      } else {
        await tx.featureFlag.upsert({ where: { key: p.key }, create: { key: p.key, updatedById: admin.userId }, update: {} });
        await tx.featureFlagWorkspace.upsert({
          where: k,
          create: { key: p.key, workspaceId: p.workspaceId, enabled: p.enabled, reason: p.reason, updatedById: admin.userId },
          update: { enabled: p.enabled, reason: p.reason, updatedById: admin.userId },
        });
      }
      const auditId = await audit(tx, admin, { workspaceId: p.workspaceId, action: "admin.flag.workspace", targetType: "FeatureFlag", targetId: p.key, reason: p.reason, before: cur?.enabled ?? null, after: p.enabled });
      return { changed: true, auditId };
    }, TX));
  });

/** The USD to ZAR rate the console shows AI cost at, and the daily platform AI cost alert. */
export const adminSetAiAlertSettings = pricingClient
  .schema(z.object({ usdZarRate: z.number().min(1).max(100).optional(), dailyPlatformAlertUsd: z.number().int().min(1).max(1_000_000).nullable().optional(), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = adminOf(ctx);
    const before = await aiAlertSettings();
    const after = {
      usdZarRate: p.usdZarRate ?? before.usdZarRate,
      dailyPlatformAlertUsd: p.dailyPlatformAlertUsd !== undefined ? p.dailyPlatformAlertUsd : before.dailyPlatformAlertUsd,
    };
    if (after.usdZarRate === before.usdZarRate && after.dailyPlatformAlertUsd === before.dailyPlatformAlertUsd) return { before, after, auditId: null };
    return done(await prisma.$transaction(async (tx) => {
      await tx.billingConfig.upsert({ where: { id: "singleton" }, create: { id: "singleton", usdZarRate: after.usdZarRate }, update: { usdZarRate: after.usdZarRate } });
      await tx.adminSettings.upsert({
        where: { id: "singleton" },
        create: { id: "singleton", dailyPlatformAlertUsd: after.dailyPlatformAlertUsd, updatedById: admin.userId },
        update: { dailyPlatformAlertUsd: after.dailyPlatformAlertUsd, updatedById: admin.userId },
      });
      const auditId = await audit(tx, admin, { action: "admin.ai.alert_settings", targetType: "AdminSettings", targetId: "singleton", reason: p.reason, before: { usdZarRate: before.usdZarRate, dailyPlatformAlertUsd: before.dailyPlatformAlertUsd }, after });
      return { before, after, auditId };
    }, TX));
  });
