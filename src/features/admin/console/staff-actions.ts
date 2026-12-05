"use server";

/** Nexa staff roles, admin settings and the approval queue (docs/revamp/contracts/admin.md 8.1). */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { prisma } from "@/lib/db";

import { audit, confirm, consoleClient, id, reason, staffClient, targetUser, TX, type Admin } from "./client";
import { AdminError, assertConfirm, userConfirmToken } from "./core";
import { cancelApproval, decideApproval } from "./gated";

function done<T>(r: T): T {
  revalidatePath("/dashboard/admin", "layout");
  return r;
}

const staffRole = z.enum(["SUPPORT", "FINANCE", "ENGINEERING", "SUPER_ADMIN"]);

/** Sets a Nexa admin's staff role. Not your own; never leaves Nexa without a super admin. */
export const adminSetStaffRole = staffClient
  .schema(z.object({ userId: id, role: staffRole, reason, confirm }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const u = await targetUser(tx, admin, p.userId, "demote");
      assertConfirm(p.confirm, userConfirmToken(u));
      if (u.platformRole !== "NEXA_ADMIN") throw new AdminError("CONFLICT", "Only Nexa admins have a staff role; make them a Nexa admin first");
      const cur = await tx.user.findUniqueOrThrow({ where: { id: u.id }, select: { nexaStaffRole: true } });
      const before = cur.nexaStaffRole ?? "SUPER_ADMIN";
      if (before === p.role) return { changed: false, auditId: null };
      if (before === "SUPER_ADMIN") {
        const supers = await tx.user.count({ where: { platformRole: "NEXA_ADMIN", deletedAt: null, id: { not: u.id }, OR: [{ nexaStaffRole: null }, { nexaStaffRole: "SUPER_ADMIN" }] } });
        if (supers === 0) throw new AdminError("CONFLICT", "That's the last super admin");
      }
      await tx.user.update({ where: { id: u.id }, data: { nexaStaffRole: p.role } });
      const auditId = await audit(tx, admin, { action: "admin.staff.role", targetType: "User", targetId: u.id, reason: p.reason, before: { role: before }, after: { role: p.role } });
      return { changed: true, auditId };
    }, TX));
  });

export const adminSetAdminSettings = staffClient
  .schema(z.object({ refundApprovalCents: z.number().int().min(0).max(100_000_000), reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return done(await prisma.$transaction(async (tx) => {
      const cur = await tx.adminSettings.findUnique({ where: { id: "singleton" }, select: { refundApprovalCents: true } });
      if (cur?.refundApprovalCents === p.refundApprovalCents) return { changed: false, auditId: null };
      await tx.adminSettings.upsert({
        where: { id: "singleton" },
        create: { id: "singleton", refundApprovalCents: p.refundApprovalCents, updatedById: admin.userId },
        update: { refundApprovalCents: p.refundApprovalCents, updatedById: admin.userId },
      });
      const auditId = await audit(tx, admin, { action: "admin.settings.update", targetType: "AdminSettings", targetId: "singleton", reason: p.reason, before: cur, after: { refundApprovalCents: p.refundApprovalCents } });
      return { changed: true, auditId };
    }, TX));
  });

/** Approves (and runs) or rejects another admin's request. Needs admin.approve and the action's own permission. */
export const adminDecideApproval = consoleClient
  .schema(z.object({ id, approve: z.boolean(), note: reason }))
  .action(async ({ parsedInput: p, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    if (!admin.permissions.includes("admin.approve")) throw new AdminError("FORBIDDEN", "Deciding requests needs admin.approve");
    return done(await decideApproval(admin, p));
  });

/** The requester withdraws their own pending request. */
export const adminCancelApproval = consoleClient
  .schema(z.object({ id, reason }))
  .action(async ({ parsedInput: p, ctx }) => done(await cancelApproval((ctx as { admin: Admin }).admin, p)));
