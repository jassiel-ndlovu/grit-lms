/**
 * /api/blob/upload-token — issues signed upload tokens for client-side
 * Vercel Blob uploads.
 *
 * The browser POSTs a HandleUploadBody (produced by `upload()` from
 * @vercel/blob/client) along with a clientPayload describing the kind of
 * upload. This route verifies the session, role, and pathname, then returns
 * a signed token the browser uses to PUT the file directly to Blob.
 *
 * Authorization summary:
 *   - All uploads require a valid session.
 *   - course-cover, lesson-attachment, lesson-upload, test-question-image
 *     → TUTOR only.
 *   - submission → STUDENT (their own work) or TUTOR (memo / model-answer
 *     files attached to the same assignment).
 *   - test-answer → STUDENT (their answer) or TUTOR (the model answer,
 *     recorded from the test preview).
 *   - user-avatar → any logged-in user (uploads to their own folder).
 */

import { NextResponse } from "next/server";
import type { HandleUploadBody } from "@vercel/blob/client";

import { capBlock } from "@/features/billing/caps";
import { auth } from "@/lib/auth";
import { staffFor } from "@/features/courses/lib/tenancy-where";
import { prisma } from "@/lib/db";
import { BlobKind } from "@/lib/blob/paths";
import { issueUploadToken, type ClientPayload } from "@/lib/blob/server";
import { effectiveRole } from "@/lib/roles";

export async function POST(request: Request): Promise<NextResponse> {
  const body = (await request.json()) as HandleUploadBody;

  try {
    const result = await issueUploadToken({
      body,
      request,
      authorize: async ({ payload, pathname }) => {
        const session = await auth();
        if (!session?.user) {
          throw new Error("Not authenticated");
        }

        assertRoleAllowsKind(session.user.role, payload.kind);

        // A brief for a saved assignment must belong to one of the tutor's
        // own courses. A draft id (assignment not saved yet) has no row.
        if (payload.kind === BlobKind.AssignmentBrief) {
          const submissionId = pathname.split("/")[1];
          const existing = await prisma.submission.findUnique({
            where: { id: submissionId },
            select: { course: { select: { staff: staffFor(session.user.email) } } },
          });
          if (existing && existing.course.staff.length === 0) {
            throw new Error("Cannot upload a brief to another tutor's assignment");
          }
        }

        // For user-avatar, ensure the path targets the requester's own folder.
        if (payload.kind === BlobKind.UserAvatar) {
          const expectedPrefix = `users/${session.user.id}/avatar/`;
          if (!pathname.startsWith(expectedPrefix)) {
            throw new Error("Cannot upload avatar to another user's folder");
          }
        }

        // An organisation's logo: only staff whose role there includes branding.
        if (payload.kind === BlobKind.WorkspaceLogo) {
          const workspaceId = pathname.split("/")[1];
          const m = await prisma.membership.findFirst({
            where: { workspaceId, userId: session.user.id, status: "ACTIVE" },
            select: { role: true, presetRole: true, customRole: { select: { id: true, name: true, permissions: true, scope: true } } },
          });
          const allowed = m && effectiveRole({ role: m.role, presetRole: m.presetRole, customRole: m.customRole ?? null }).permissions.includes("workspace.branding");
          if (!allowed) throw new Error("Only staff who manage branding can upload this organisation's logo");
        }

        // Help-centre screenshots go in the requester's own folder.
        if (payload.kind === BlobKind.SupportAttachment && !pathname.startsWith(`support/${session.user.id}/`)) {
          throw new Error("Cannot upload to another user's folder");
        }

        // A hard-stop storage limit (contracts/admin.md 8.3).
        const workspaceId = await uploadWorkspace(pathname);
        if (workspaceId && (await capBlock(prisma, workspaceId, "STORAGE_MB"))) {
          throw new Error("This workspace is out of storage");
        }

        return {
          tokenPayload: JSON.stringify({
            kind: payload.kind,
            userId: session.user.id,
          }),
        };
      },
    });

    return NextResponse.json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "Upload denied";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

/** The workspace an upload belongs to, from its path; null for personal folders and unsaved drafts. */
async function uploadWorkspace(pathname: string): Promise<string | null> {
  const [root, id] = pathname.split("/");
  if (!id) return null;
  if (root === "workspaces") return id;
  if (root === "courses") return (await prisma.course.findUnique({ where: { id }, select: { workspaceId: true } }))?.workspaceId ?? null;
  if (root === "tests") return (await prisma.test.findUnique({ where: { id }, select: { course: { select: { workspaceId: true } } } }))?.course?.workspaceId ?? null;
  if (root === "submissions") return (await prisma.submission.findUnique({ where: { id }, select: { course: { select: { workspaceId: true } } } }))?.course?.workspaceId ?? null;
  return null;
}

function assertRoleAllowsKind(role: string, kind: ClientPayload["kind"]): void {
  switch (kind) {
    case BlobKind.CourseCover:
    case BlobKind.LessonAttachment:
    case BlobKind.LessonUpload:
    case BlobKind.TestQuestionImage:
    case BlobKind.AssignmentBrief:
      if (role !== "TUTOR") {
        throw new Error("Tutor role required for this upload kind");
      }
      return;
    case BlobKind.Submission:
      // Both sides write into an assignment's folder: students upload the
      // work, tutors upload memo / model-answer files alongside it.
      if (role !== "STUDENT" && role !== "TUTOR") {
        throw new Error("Student or tutor role required for submission uploads");
      }
      return;
    case BlobKind.TestAnswer:
      // Students upload their answer; tutors upload the model answer from
      // the test preview, which is stored as that question's key.
      if (role !== "STUDENT" && role !== "TUTOR") {
        throw new Error("Student or tutor role required for test answer uploads");
      }
      return;
    case BlobKind.UserAvatar:
    case BlobKind.SupportAttachment:
    case BlobKind.WorkspaceLogo:
      // Any authenticated user (the path check above keeps it to their own folder).
      return;
    default:
      throw new Error("Unknown upload kind");
  }
}
