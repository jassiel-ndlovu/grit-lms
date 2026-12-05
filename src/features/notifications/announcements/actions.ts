"use server";

/**
 * Announcements for everyone signed in (docs/revamp/contracts/admin.md 8.9).
 * B's shell calls `getActiveAnnouncements` and renders the banners.
 */

import { z } from "zod";

import { prisma } from "@/lib/db";
import { viewerActionClient } from "@/lib/safe-action";
import { requireViewer } from "@/lib/viewer";

import { activeAnnouncementsFor } from "./data";

/** The live banners for the signed-in viewer, MAINTENANCE first. */
export async function getActiveAnnouncements() {
  const viewer = await requireViewer();
  return activeAnnouncementsFor(viewer);
}

/** Closes a banner for this person. MAINTENANCE banners can't be closed. */
export const dismissAnnouncement = viewerActionClient
  .schema(z.object({ id: z.string().min(1).max(64) }))
  .action(async ({ parsedInput: p, ctx }) => {
    const a = await prisma.announcement.findUnique({ where: { id: p.id }, select: { kind: true, dismissible: true } });
    if (!a || a.kind === "MAINTENANCE" || !a.dismissible) return { changed: false };
    const r = await prisma.announcementDismissal.createMany({ data: [{ announcementId: p.id, userId: ctx.viewer.user.id }], skipDuplicates: true });
    return { changed: r.count > 0 };
  });
