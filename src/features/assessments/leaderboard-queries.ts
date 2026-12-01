import "server-only";

/**
 * Leaderboard reads (contracts/leaderboards.md): which boards a person
 * sees, and a board's rows for its score and period. Ranks are worked out
 * by lib/leaderboards.ts on every read.
 */

import { cache } from "react";

import type { Prisma } from "@/generated/prisma";
import { SERVICES } from "@/features/billing/catalogue";
import { hasService } from "@/features/billing/services";
import { manageableBy, type CourseScope } from "@/features/courses/lib/course-access";
import { enrolledStudent } from "@/features/courses/lib/tenancy-where";
import { prisma } from "@/lib/db";
import { DEFAULT_TIME_ZONE } from "@/lib/datetime";
import { getViewer } from "@/lib/viewer";

import { dayRange, inRange, periodRange, placeText, previousRange, rankRows, rowText, type LeaderboardScoreKey, type Range, type Ranking, type ScoreRow } from "./lib/leaderboards";

/** False until the service leaves "later" in the catalogue: no links, no pages. */
export const leaderboardsLive = () => SERVICES.leaderboards.status === "v1";

/** Every course on the board has the service. */
export const boardHasService = cache(async (courseIdsKey: string): Promise<boolean> => {
  const viewer = await getViewer();
  if (!viewer || !leaderboardsLive()) return false;
  const ids = courseIdsKey.split(",").filter(Boolean);
  if (!ids.length) return false;
  for (const id of ids) if (!(await hasService(viewer, id, "leaderboards"))) return false;
  return true;
});
export const boardOn = (courseIds: string[]) => boardHasService([...courseIds].sort().join(","));

const boardSelect = {
  id: true,
  workspaceId: true,
  title: true,
  score: true,
  period: true,
  startsAt: true,
  endsAt: true,
  fullNames: true,
  archivedAt: true,
  createdAt: true,
  testId: true,
  test: { select: { id: true, title: true, courseId: true, totalPoints: true, isActive: true, dueDate: true, releaseAutoMarksToStudent: true } },
  courses: { select: { course: { select: { id: true, name: true } } } },
} satisfies Prisma.LeaderboardSelect;

export type Board = Prisma.LeaderboardGetPayload<{ select: typeof boardSelect }>;

export const boardCourseIds = (b: Pick<Board, "courses">) => b.courses.map((c) => c.course.id);

/** Boards every one of whose courses the staff member manages. */
const managedWhere = (scope: CourseScope): Prisma.LeaderboardWhereInput => ({
  courses: { some: {}, every: { course: manageableBy(scope) } },
});

export async function listBoardsForStaff(scope: CourseScope, workspaceId: string): Promise<Board[]> {
  return prisma.leaderboard.findMany({
    where: { workspaceId, ...managedWhere(scope) },
    orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }],
    select: boardSelect,
  });
}

export async function getBoardForStaff(id: string, scope: CourseScope): Promise<Board | null> {
  return prisma.leaderboard.findFirst({ where: { id, ...managedWhere(scope) }, select: boardSelect });
}

/** Open boards with at least one of the student's courses, whose service is on. */
export async function listBoardsForStudent(studentId: string): Promise<Board[]> {
  const boards = await prisma.leaderboard.findMany({
    where: { archivedAt: null, courses: { some: { course: enrolledStudent(studentId) } } },
    orderBy: { createdAt: "desc" },
    select: boardSelect,
  });
  const out: Board[] = [];
  for (const b of boards) if (await boardOn(boardCourseIds(b))) out.push(b);
  return out;
}

export async function getBoardForStudent(id: string, studentId: string): Promise<Board | null> {
  const b = await prisma.leaderboard.findFirst({
    where: { id, archivedAt: null, courses: { some: { course: enrolledStudent(studentId) } } },
    select: boardSelect,
  });
  return b && (await boardOn(boardCourseIds(b))) ? b : null;
}

/**
 * A parent's view (contracts/leaderboards.md Draft 2): their child's place
 * on each open board, not the board. Marks count once the child may see
 * them, as on the child's own page. Empty until the service is live.
 */
export async function placesForChild(childUserId: string, now: Date): Promise<Array<{ id: string; title: string; place: string; detail: string | null }>> {
  if (!leaderboardsLive()) return [];
  const student = await prisma.student.findUnique({ where: { userId: childUserId }, select: { id: true } });
  if (!student) return [];
  const boards = await listBoardsForStudent(student.id);
  if (!boards.length) return [];
  const zones = new Map(
    (await prisma.workspace.findMany({ where: { id: { in: [...new Set(boards.map((b) => b.workspaceId))] } }, select: { id: true, timezone: true } })).map((w) => [w.id, w.timezone]),
  );
  const out = await Promise.all(
    boards.map(async (b) => {
      const read = await readBoard(b, now, zones.get(b.workspaceId) ?? DEFAULT_TIME_ZONE, { forStudent: true });
      const place = placeText(read.ranking, student.id);
      const me = read.ranking.ranked.find((r) => r.studentId === student.id);
      return place ? { id: b.id, title: b.title, place, detail: me ? rowText(b.score as LeaderboardScoreKey, me, read.outOf) : null } : null;
    }),
  );
  return out.filter((x) => x !== null);
}

/* ─── Rows ─────────────────────────────────────────────────────────────── */

/** Students enrolled on any of the courses, once each. */
async function participants(courseIds: string[]) {
  return prisma.student.findMany({
    where: { user: { is: { learners: { some: { enrollments: { some: { courseId: { in: courseIds }, endedAt: null } } } } } } },
    select: { id: true, fullName: true },
    orderBy: { fullName: "asc" },
  });
}

const within = (r: Range): Prisma.DateTimeFilter => ({ ...(r.from ? { gte: r.from } : {}), ...(r.to ? { lt: r.to } : {}) });

export type BoardRead = {
  ranking: Ranking;
  range: Range;
  /** WEEK and MONTH: last period's top three. */
  previous: Ranking | null;
  /** TEST: marks out of. */
  outOf: number | null;
  /** TEST: open now, so the page refreshes often. */
  live: boolean;
};

/**
 * A board's ranking now. `forStudent`: a test's marks count only once
 * the student may see them (the RELEASED_GRADE rule); until then that row
 * waits with "still to come".
 */
export async function readBoard(board: Board, now: Date, timeZone: string, opts: { forStudent: boolean }): Promise<BoardRead> {
  const courseIds = board.score === "TEST" && board.test ? [board.test.courseId] : boardCourseIds(board);
  const people = await participants(courseIds);
  const range = periodRange(board.period, now, timeZone, { startsAt: board.startsAt, endsAt: board.endsAt });
  const score = board.score as LeaderboardScoreKey;
  const rows = await scoreRows(board, score, people, courseIds, range, timeZone, opts.forStudent);
  const prevRange = previousRange(board.period, now, timeZone);
  const previous = prevRange ? rankRows(await scoreRows(board, score, people, courseIds, prevRange, timeZone, opts.forStudent), score) : null;
  const t = board.test;
  return {
    ranking: rankRows(rows, score),
    range,
    previous: previous && previous.ranked.length ? { ranked: previous.ranked.filter((r) => r.rank <= 3), waiting: [] } : null,
    outOf: t ? t.totalPoints : null,
    live: Boolean(t?.isActive && t.dueDate > now),
  };
}

async function scoreRows(
  board: Board,
  score: LeaderboardScoreKey,
  people: Array<{ id: string; fullName: string }>,
  courseIds: string[],
  range: Range,
  timeZone: string,
  forStudent: boolean,
): Promise<ScoreRow[]> {
  const ids = people.map((p) => p.id);
  const value = new Map<string, number>();
  const tie = new Map<string, number>();
  const started = new Set<string>();
  const add = (m: Map<string, number>, id: string, n: number) => m.set(id, (m.get(id) ?? 0) + n);

  if (score === "PRACTICE") {
    const days = await prisma.practiceDay.findMany({
      where: { studentId: { in: ids }, courseId: { in: courseIds }, day: dayRange(range, timeZone), answered: { gt: 0 } },
      select: { studentId: true, day: true, answered: true },
    });
    const seen = new Map<string, Set<number>>();
    for (const d of days) {
      add(value, d.studentId, d.answered);
      const s = seen.get(d.studentId) ?? new Set<number>();
      s.add(d.day.getTime());
      seen.set(d.studentId, s);
      started.add(d.studentId);
    }
    for (const [id, s] of seen) tie.set(id, s.size);
  } else if (score === "TASKS") {
    const [entries, tests] = await Promise.all([
      prisma.submissionEntry.findMany({
        where: { studentId: { in: ids }, submission: { courseId: { in: courseIds } }, submittedAt: within(range), status: { in: ["SUBMITTED", "GRADED", "LATE"] } },
        select: { studentId: true, submissionId: true, submittedAt: true, submission: { select: { dueDate: true } } },
      }),
      prisma.testSubmission.findMany({
        where: { studentId: { in: ids }, test: { courseId: { in: courseIds } }, submittedAt: within(range), status: { in: ["SUBMITTED", "GRADED", "LATE"] } },
        select: { studentId: true, testId: true, submittedAt: true, test: { select: { dueDate: true } } },
      }),
    ]);
    const counted = new Set<string>();
    const count = (studentId: string, key: string, at: Date, due: Date) => {
      if (counted.has(`${studentId}:${key}`)) return;
      counted.add(`${studentId}:${key}`);
      add(value, studentId, 1);
      if (at <= due) add(tie, studentId, 1);
      started.add(studentId);
    };
    for (const e of entries) count(e.studentId, `a:${e.submissionId}`, e.submittedAt, e.submission.dueDate);
    for (const t of tests) if (t.submittedAt) count(t.studentId, `t:${t.testId}`, t.submittedAt, t.test.dueDate);
  } else if (score === "TEST") {
    const t = board.test;
    if (t) {
      const subs = await prisma.testSubmission.findMany({
        where: { testId: t.id, studentId: { in: ids }, submittedAt: { not: null }, status: { in: ["SUBMITTED", "GRADED", "LATE"] } },
        select: { studentId: true, score: true, status: true, startedAt: true, submittedAt: true },
      });
      for (const s of subs) {
        // Students see only marks released to them.
        if (forStudent && s.status !== "GRADED" && !t.releaseAutoMarksToStudent) continue;
        if (!s.submittedAt || (s.submittedAt && !inRange(s.submittedAt, range))) continue;
        value.set(s.studentId, s.score ?? 0);
        tie.set(s.studentId, Math.max(0, (s.submittedAt.getTime() - s.startedAt.getTime()) / 1000));
        started.add(s.studentId);
      }
    }
  } else {
    const points = await prisma.leaderboardPoints.findMany({
      where: { leaderboardId: board.id, studentId: { in: ids }, createdAt: within(range) },
      select: { studentId: true, points: true },
    });
    for (const p of points) {
      add(value, p.studentId, p.points);
      started.add(p.studentId);
    }
  }

  return people.map((p) => ({ studentId: p.id, fullName: p.fullName, value: value.get(p.id) ?? 0, tie: tie.get(p.id) ?? 0, started: started.has(p.id) }));
}

/** A POINTS board's recent points, newest first, for its tutors. */
export async function recentPoints(boardId: string, take = 30) {
  const rows = await prisma.leaderboardPoints.findMany({
    where: { leaderboardId: boardId },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, studentId: true, points: true, reason: true, createdAt: true },
  });
  const names = new Map(
    (await prisma.student.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.studentId))] } }, select: { id: true, fullName: true } })).map((s) => [s.id, s.fullName]),
  );
  return rows.map((r) => ({ ...r, fullName: names.get(r.studentId) ?? "Former student" }));
}

/** Courses and published tests a staff member can put on a board. */
export async function boardChoices(scope: CourseScope, workspaceId: string) {
  const courses = await prisma.course.findMany({
    where: { AND: [manageableBy(scope), { workspaceId }] },
    select: { id: true, name: true, tests: { where: { isActive: true }, select: { id: true, title: true, dueDate: true }, orderBy: { dueDate: "desc" }, take: 30 } },
    orderBy: { name: "asc" },
  });
  return courses;
}

/** Is the student on the board's courses? For a student opening the board. */
export async function studentOnBoard(board: Board, studentId: string): Promise<boolean> {
  const ids = board.score === "TEST" && board.test ? [board.test.courseId] : boardCourseIds(board);
  return (await prisma.course.count({ where: { id: { in: ids }, ...enrolledStudent(studentId) } })) > 0;
}
