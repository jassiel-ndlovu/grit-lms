import "server-only";

/**
 * Loads a course for the tutor's course pages (overview, lessons,
 * settings, services) and checks the signed-in user may manage it: they
 * teach it (CourseStaff), or they own or administer its workspace
 * (`canManageCourse`, issue #192).
 */

import { notFound, redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { getViewer } from "@/lib/viewer";

import { canManageCourse, getCourseScope } from "./course-access";
import { getCourseDetailById, type CourseDetail } from "./queries";
import { teacherFrom } from "@/features/courses/lib/teacher";

export type TutorCourseResult =
  | { ok: true; course: CourseDetail; tutorId: string; userId: string; edits: boolean }
  | { ok: false; message: string };

/**
 * `seeOnly`: staff who may see the course (`content.view`) but not edit it,
 * such as support staff, open it read-only (`edits: false`). Only the
 * overview passes it; the editing views stay closed to them.
 */
export async function loadTutorCourse(id: string, { seeOnly = false }: { seeOnly?: boolean } = {}): Promise<TutorCourseResult> {
  const session = await auth();
  if (!session?.user) redirect("/");
  const viewer = seeOnly ? await getViewer() : null;
  const staff = session.user.role === "TUTOR" || viewer?.persona === "staff";
  if (!staff) redirect("/dashboard");

  const tutor = teacherFrom(session.user);

  const scope = await getCourseScope(session.user.id);
  const [course, owns] = await Promise.all([getCourseDetailById(id), canManageCourse(id, scope)]);
  if (!course) notFound();
  if (owns && session.user.role === "TUTOR") return { ok: true, course, tutorId: tutor.id, userId: session.user.id, edits: true };
  // Someone else's course looks the same as a missing one (the 404 page).
  if (!seeOnly || !(await canManageCourse(id, await getCourseScope(session.user.id, "content.view")))) notFound();

  return { ok: true, course, tutorId: tutor.id, userId: session.user.id, edits: false };
}
