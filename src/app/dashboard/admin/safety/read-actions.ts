"use server";

/**
 * Two of A's trust-and-safety reads that a dialog needs from the browser
 * (contracts/admin.md 8.10a). Each is a thin pass-through: A's query does
 * the permission check, and the chat read writes its own audit row.
 */

import { unstable_rethrow } from "next/navigation";

import { splitServerError } from "@/components/admin/action-result";
import { AdminError } from "@/features/admin/console/core";
import { adminPreviewAnnouncementReach, adminViewStudyChat } from "@/features/admin/console/safety-queries";

type Out<T> = { data: T } | { error: string };

/** A's own errors are safe to show; anything else gets a plain message. Redirects (signed out, admin session ended) go through. */
function fail(e: unknown): { error: string } {
  unstable_rethrow(e);
  if (e instanceof AdminError) return { error: splitServerError(e.message).message };
  return { error: "That didn't work. Try again." };
}

/** Roughly how many people these targets reach today. */
export async function previewReach(t: { personas: string[]; workspaceIds: string[]; branchIds: string[]; tierKeys: string[] }): Promise<Out<{ users: number; workspaces: number }>> {
  try {
    return { data: await adminPreviewAnnouncementReach(t) };
  } catch (e) {
    return fail(e);
  }
}

export type StudyChatRead = Awaited<ReturnType<typeof adminViewStudyChat>>;

/** The whole chat, read for a reason; A writes `admin.study_chat.view`. */
export async function readStudyChat(input: { chatId: string; reason: string }): Promise<Out<StudyChatRead>> {
  try {
    return { data: await adminViewStudyChat(input) };
  } catch (e) {
    return fail(e);
  }
}
