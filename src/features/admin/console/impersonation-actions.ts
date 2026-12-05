"use server";

/** Impersonation actions (docs/revamp/contracts/admin.md 3.6). */

import { z } from "zod";

import { actionClient } from "@/lib/safe-action";
import { prisma } from "@/lib/db";

import { id, impersonateClient, reason, targetUser, type Admin } from "./client";
import { AdminError, suspensionActive } from "./core";
import { startImpersonationFor, stopImpersonationNow } from "./impersonation";

export const adminStartImpersonation = impersonateClient
  .schema(z.object({ userId: id, minutes: z.number().int().min(5).max(60).default(30), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const u = await targetUser(prisma, admin, p.userId, "impersonate");
    if (u.deletedAt) throw new AdminError("CONFLICT", "This account was deleted");
    if (suspensionActive(u)) throw new AdminError("CONFLICT", "This account is paused; unpause it first");
    const r = await startImpersonationFor(admin, u, { minutes: p.minutes, reason: p.reason });
    return { endsAt: r.endsAt, redirectTo: "/dashboard" as const, auditId: r.auditId };
  });

/** Any session may call this; it only ever ends an impersonation and restores the admin's own session. */
export const stopImpersonation = actionClient
  .schema(z.object({}))
  .action(async () => {
    const r = await stopImpersonationNow();
    return { redirectTo: r.viewedUserId && r.restored ? `/dashboard/admin/accounts/${r.viewedUserId}` : r.restored ? "/dashboard" : "/auth", restored: r.restored };
  });
