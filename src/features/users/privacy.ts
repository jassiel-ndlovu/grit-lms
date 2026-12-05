/**
 * Legal holds and data request records (docs/revamp/contracts/admin.md
 * 8.12, 8.13). Account deletion, the retention runner and the console call
 * these. Recording a request never stops the action it records: a logging
 * failure is reported and swallowed. Server only.
 */

import "server-only";

import type { Prisma } from "@/generated/prisma";
import { dataRequestDueAt } from "@/features/admin/console/privacy-core";
import { prisma } from "@/lib/db";

export async function userOnHold(userId: string): Promise<boolean> {
  return (await prisma.legalHold.count({ where: { userId, releasedAt: null } })) > 0;
}

export async function workspaceOnHold(workspaceId: string): Promise<boolean> {
  return (await prisma.legalHold.count({ where: { workspaceId, releasedAt: null } })) > 0;
}

/** Every account and workspace under an active hold, for filtering bulk deletes. */
export async function heldIds(): Promise<{ userIds: string[]; workspaceIds: string[] }> {
  const rows = await prisma.legalHold.findMany({ where: { releasedAt: null }, select: { userId: true, workspaceId: true } });
  return {
    userIds: [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))],
    workspaceIds: [...new Set(rows.map((r) => r.workspaceId).filter((x): x is string => !!x))],
  };
}

/* ------------------------------------------------------------------------- */
/* Data request records                                                      */
/* ------------------------------------------------------------------------- */

function swallow(what: string) {
  return (e: unknown) => console.error(`[data-requests] ${what}:`, (e as Error).message);
}

/** A self-service export finished: one DONE row (signing in verified the person). */
export async function recordSelfExport(userId: string, actorUserId: string, completion: Record<string, unknown>, now: Date = new Date()): Promise<void> {
  await prisma.dataRequest.create({
    data: {
      kind: "EXPORT", userId, via: "SELF", status: "DONE", receivedAt: now, dueAt: dataRequestDueAt(now), verifiedAt: now,
      completedAt: now, createdById: actorUserId, completion: completion as Prisma.InputJsonValue,
    },
  }).catch(swallow("self export"));
}

/** A deletion was scheduled: the open DELETION request moves to IN_PROGRESS, or a SELF one is made. */
export async function recordDeletionScheduled(userId: string, actorUserId: string, deleteOn: string, now: Date = new Date()): Promise<void> {
  try {
    const open = await prisma.dataRequest.updateMany({
      where: { userId, kind: "DELETION", status: { in: ["RECEIVED", "VERIFYING", "IN_PROGRESS"] } },
      data: { status: "IN_PROGRESS", completion: { scheduledFor: deleteOn } },
    });
    if (open.count) return;
    await prisma.dataRequest.create({
      data: {
        kind: "DELETION", userId, via: "SELF", status: "IN_PROGRESS", receivedAt: now, dueAt: dataRequestDueAt(now), verifiedAt: now,
        createdById: actorUserId, completion: { scheduledFor: deleteOn },
      },
    });
  } catch (e) {
    swallow("deletion scheduled")(e);
  }
}

/** The person (or their tutor) cancelled the deletion: its open request is closed as refused by them. */
export async function recordDeletionCancelled(userId: string, now: Date = new Date()): Promise<void> {
  await prisma.dataRequest.updateMany({
    where: { userId, kind: "DELETION", status: { in: ["RECEIVED", "VERIFYING", "IN_PROGRESS"] } },
    data: { status: "REFUSED", refusedReason: "Cancelled before the account was deleted", completedAt: now },
  }).catch(swallow("deletion cancelled"));
}

/** The account was anonymised: open DELETION requests are DONE, with what the law makes us keep. */
export async function recordDeletionDone(userId: string, now: Date = new Date()): Promise<void> {
  await prisma.dataRequest.updateMany({
    where: { userId, kind: "DELETION", status: { in: ["RECEIVED", "VERIFYING", "IN_PROGRESS"] } },
    data: {
      status: "DONE", completedAt: now,
      completion: { deletedAt: now.toISOString(), kept: ["invoices, payments, refunds and credit notes (tax law, 5 years), under the name Former user", "audit rows"] },
    },
  }).catch(swallow("deletion done"));
}
