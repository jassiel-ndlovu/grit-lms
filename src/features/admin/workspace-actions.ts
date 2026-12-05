"use server";

/**
 * Nexa admin workspace actions (#206). Each needs its admin permission
 * (contracts/admin.md 8.1) and the admin sign-in rules, takes a note, and
 * writes an AuditLog row.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { grantCreditsFor } from "@/features/ai-credits/credits";
import { switchTeachingOnFor } from "@/features/workspaces/teaching";

import { accountsClient, moneyClient, type Admin } from "./console/client";

/** Switches teaching back on for an organisation that switched it off. Only a Nexa admin can. */
export const adminSwitchTeachingOn = accountsClient
  .schema(z.object({ workspaceId: z.string().min(1).max(64), note: z.string().trim().min(3).max(500) }))
  .action(async ({ parsedInput, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    const r = await switchTeachingOnFor({ userId: admin.userId, impersonatorUserId: null }, parsedInput);
    revalidatePath("/dashboard/admin", "layout");
    return r;
  });

/** Gives (or, negative, takes back) AI credits: bought credits for the organisation, or personal ones for one person. With a note; audited. */
export const adminGrantAiCredits = moneyClient
  .schema(z.object({ workspaceId: z.string().min(1).max(64), credits: z.number().int(), pool: z.enum(["BOUGHT", "PERSONAL"]), userId: z.string().min(1).max(64).optional(), note: z.string().trim().min(3).max(500) }))
  .action(async ({ parsedInput, ctx }) => {
    const admin = (ctx as { admin: Admin }).admin;
    return grantCreditsFor({ userId: admin.userId, impersonatorUserId: null }, parsedInput);
  });
