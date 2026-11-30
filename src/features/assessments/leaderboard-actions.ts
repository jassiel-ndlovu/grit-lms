"use server";

/**
 * Leaderboard writes (contracts/leaderboards.md). Staff set boards up for
 * courses they manage: a tutor their own, an owner or admin any in the
 * organisation. Every course on a board must have the service.
 */

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { zonedTime } from "@/features/booking/booking-math";
import { getCourseScope } from "@/features/courses/course-access";
import { manageableBy } from "@/features/courses/lib/course-access";
import { DEFAULT_TIME_ZONE } from "@/lib/datetime";
import { prisma } from "@/lib/db";
import { tutorActionClient } from "@/lib/safe-action";
import { UserError } from "@/lib/user-error";
import { getViewer } from "@/lib/viewer";

import { boardCourseIds, boardOn, getBoardForStaff, leaderboardsLive } from "./leaderboard-queries";
import { boardProblem, COURSES_MAX, POINTS_MAX, REASON_MAX, TITLE_MAX } from "./lib/leaderboards";

const id = z.string().min(1).max(40);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const NOT_ON = "Leaderboards need Pro on every course on the board.";
const GONE = "This leaderboard was deleted or you can't change it.";
const PATH = "/dashboard/leaderboards";

async function staffContext(userId: string) {
  if (!leaderboardsLive()) throw new UserError(NOT_ON);
  const viewer = await getViewer();
  const workspace = viewer?.workspace;
  if (!viewer || !workspace) throw new UserError("Open a workspace first.");
  if (workspace.readOnly) throw new UserError("This workspace is read-only.");
  const scope = await getCourseScope(userId);
  return { scope, workspaceId: workspace.id, timeZone: workspace.timezone || DEFAULT_TIME_ZONE };
}

/** "2026-12-01" at midnight in the workspace's time zone; `after` gives the next midnight. */
function dayStart(d: string, timeZone: string, after = false): Date {
  const [y, m, dd] = d.split("-").map(Number);
  return zonedTime(y, m, dd + (after ? 1 : 0), 0, timeZone);
}

export const createLeaderboard = tutorActionClient
  .schema(
    z.object({
      title: z.string().max(TITLE_MAX * 2),
      score: z.enum(["PRACTICE", "TASKS", "TEST", "POINTS"]),
      period: z.enum(["WEEK", "MONTH", "DATES", "ALL"]),
      courseIds: z.array(id).max(COURSES_MAX * 2),
      testId: id.nullable().optional(),
      startsOn: day.nullable().optional(),
      endsOn: day.nullable().optional(),
      fullNames: z.boolean(),
    }),
  )
  .action(async ({ parsedInput: p, ctx }) => {
    const { scope, workspaceId, timeZone } = await staffContext(ctx.session.user.id);
    let courseIds = [...new Set(p.courseIds)];
    let period = p.period;
    let testId: string | null = null;
    if (p.score === "TEST") {
      const test = p.testId
        ? await prisma.test.findFirst({ where: { id: p.testId, course: { AND: [manageableBy(scope), { workspaceId }] } }, select: { id: true, courseId: true } })
        : null;
      if (!test) throw new UserError("Choose a test on a course you teach.");
      testId = test.id;
      courseIds = [test.courseId];
      // A competition counts the whole test.
      period = "ALL";
    }
    const startsAt = period === "DATES" && p.startsOn ? dayStart(p.startsOn, timeZone) : null;
    const endsAt = period === "DATES" && p.endsOn ? dayStart(p.endsOn, timeZone, true) : null;
    const problem = boardProblem({ title: p.title.trim(), score: p.score, period, courseIds, testId, startsAt, endsAt });
    if (problem) throw new UserError(problem);

    const allowed = await prisma.course.count({ where: { AND: [{ id: { in: courseIds } }, manageableBy(scope), { workspaceId }] } });
    if (allowed !== courseIds.length) throw new UserError("Choose courses you teach in this workspace.");
    if (!(await boardOn(courseIds))) throw new UserError(NOT_ON);

    const board = await prisma.leaderboard.create({
      data: {
        workspaceId,
        title: p.title.trim(),
        score: p.score,
        period,
        startsAt,
        endsAt,
        testId,
        fullNames: p.fullNames,
        createdByUserId: ctx.session.user.id,
        courses: { create: courseIds.map((courseId) => ({ courseId })) },
      },
      select: { id: true },
    });
    revalidatePath(PATH, "layout");
    return { id: board.id };
  });

async function ownBoard(boardId: string, userId: string) {
  const { scope } = await staffContext(userId);
  const board = await getBoardForStaff(boardId, scope);
  if (!board) throw new UserError(GONE);
  return board;
}

export const updateLeaderboard = tutorActionClient
  .schema(z.object({ id, title: z.string().max(TITLE_MAX * 2).optional(), fullNames: z.boolean().optional(), archived: z.boolean().optional() }))
  .action(async ({ parsedInput: p, ctx }) => {
    const board = await ownBoard(p.id, ctx.session.user.id);
    const title = p.title?.trim();
    if (title !== undefined) {
      const problem = boardProblem({ title, score: board.score, period: board.period, courseIds: boardCourseIds(board), testId: board.testId, startsAt: board.startsAt, endsAt: board.endsAt });
      if (problem) throw new UserError(problem);
    }
    await prisma.leaderboard.update({
      where: { id: board.id },
      data: {
        ...(title !== undefined ? { title } : {}),
        ...(p.fullNames !== undefined ? { fullNames: p.fullNames } : {}),
        ...(p.archived !== undefined ? { archivedAt: p.archived ? new Date() : null } : {}),
      },
    });
    revalidatePath(PATH, "layout");
    return { id: board.id };
  });

export const deleteLeaderboard = tutorActionClient.schema(z.object({ id })).action(async ({ parsedInput, ctx }) => {
  const board = await ownBoard(parsedInput.id, ctx.session.user.id);
  await prisma.leaderboard.delete({ where: { id: board.id } });
  revalidatePath(PATH, "layout");
  return { id: board.id };
});

export const givePoints = tutorActionClient
  .schema(
    z.object({
      boardId: id,
      studentIds: z.array(id).min(1).max(500),
      points: z.number().int().min(-POINTS_MAX).max(POINTS_MAX),
      reason: z.string().max(REASON_MAX * 2),
    }),
  )
  .action(async ({ parsedInput: p, ctx }) => {
    const board = await ownBoard(p.boardId, ctx.session.user.id);
    if (board.score !== "POINTS") throw new UserError("Points go on a points board.");
    if (board.archivedAt) throw new UserError("This board is archived. Bring it back to give points.");
    if (p.points === 0) throw new UserError("Give at least 1 point, or take some away with a minus.");
    const reason = p.reason.trim();
    if (!reason) throw new UserError("Say what the points are for.");
    if (reason.length > REASON_MAX) throw new UserError(`Keep the reason under ${REASON_MAX} characters.`);
    const studentIds = [...new Set(p.studentIds)];
    const onBoard = await prisma.student.count({
      where: { id: { in: studentIds }, user: { is: { learners: { some: { enrollments: { some: { courseId: { in: boardCourseIds(board) }, endedAt: null } } } } } } },
    });
    if (onBoard !== studentIds.length) throw new UserError("Some of those students aren't on this board's courses.");
    await prisma.leaderboardPoints.createMany({
      data: studentIds.map((studentId) => ({ leaderboardId: board.id, studentId, points: p.points, reason, givenByUserId: ctx.session.user.id })),
    });
    revalidatePath(PATH, "layout");
    return { given: studentIds.length };
  });

export const removePoints = tutorActionClient.schema(z.object({ boardId: id, pointsId: id })).action(async ({ parsedInput: p, ctx }) => {
  const board = await ownBoard(p.boardId, ctx.session.user.id);
  const { count } = await prisma.leaderboardPoints.deleteMany({ where: { id: p.pointsId, leaderboardId: board.id } });
  if (!count) throw new UserError("Those points were already removed.");
  revalidatePath(PATH, "layout");
  return { removed: count };
});
