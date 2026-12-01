/**
 * Practice set reads (contracts/practice.md). Server only. Callers check
 * access first: course staff for the tutor shapes, enrolment for the
 * student ones, guardianship for the parent's.
 */

import "server-only";

import { cache } from "react";

import { hasService } from "@/features/billing/services";
import { enrolledStudent } from "@/features/courses/lib/tenancy-where";
import { prisma } from "@/lib/db";
import { getViewer } from "@/lib/viewer";

import { practiceEvidence, testEvidence, topicStrengths, weakTopics } from "./lib/adaptive-practice";
import { summarise, type PracticeSummary } from "./lib/practice";

/** Practice sets draw on the bank, so they share its Plus service. */
export const hasPractice = cache(async (courseId: string): Promise<boolean> => {
  const viewer = await getViewer();
  return viewer ? hasService(viewer, courseId, "question-bank") : false;
});

/** The student's Practice tab: the service is on and something is published. */
export const studentHasPractice = cache(async (courseId: string): Promise<boolean> => {
  if (!(await hasPractice(courseId))) return false;
  return (await prisma.practiceSet.count({ where: { courseId, isPublished: true, items: { some: {} } } })) > 0;
});

const reviewSelect = {
  itemId: true, box: true, dueAt: true, lastAnsweredAt: true, answered: true, correct: true,
} as const;

/** A course's sets for its tutor, newest first, with how many students have practised. */
export async function listPracticeSets(courseId: string) {
  const sets = await prisma.practiceSet.findMany({
    where: { courseId },
    orderBy: { createdAt: "desc" },
    select: { id: true, title: true, description: true, isPublished: true, _count: { select: { items: true } } },
  });
  const reviews = await prisma.practiceReview.findMany({
    where: { item: { set: { courseId } } },
    select: { studentId: true, item: { select: { setId: true } } },
    distinct: ["itemId", "studentId"],
  });
  const students = new Map<string, Set<string>>();
  for (const r of reviews) {
    const seen = students.get(r.item.setId) ?? new Set<string>();
    seen.add(r.studentId);
    students.set(r.item.setId, seen);
  }
  return sets.map(({ _count, ...s }) => ({ ...s, questions: _count.items, students: students.get(s.id)?.size ?? 0 }));
}

/** One set with its questions, in order. */
export const getPracticeSet = cache(async (setId: string, courseId: string) =>
  prisma.practiceSet.findFirst({
    where: { id: setId, courseId },
    include: { items: { orderBy: [{ order: "asc" }, { createdAt: "asc" }] } },
  }),
);

/** Each student's standing on a set, for the tutor. */
export async function practiceByStudent(
  setId: string,
  items: Array<{ id: string }>,
  studentIds: string[],
  now: Date,
): Promise<Map<string, PracticeSummary>> {
  const reviews = await prisma.practiceReview.findMany({
    where: { item: { setId }, studentId: { in: studentIds } },
    select: { ...reviewSelect, studentId: true },
  });
  return new Map(studentIds.map((id) => [id, summarise(items, reviews.filter((r) => r.studentId === id), now)]));
}

/** Published sets on a course and where the student stands on each. */
export async function listPracticeForStudent(courseId: string, studentId: string, now: Date) {
  const sets = await prisma.practiceSet.findMany({
    where: { courseId, isPublished: true, items: { some: {} } },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      description: true,
      items: { select: { id: true, reviews: { where: { studentId }, select: reviewSelect } } },
    },
  });
  return sets.map((s) => ({
    id: s.id,
    title: s.title,
    description: s.description,
    summary: summarise(s.items, s.items.flatMap((i) => i.reviews), now),
  }));
}

/** A published set on a course the student is enrolled in, with their standing. */
export async function getPracticeForStudent(setId: string, courseId: string, studentId: string) {
  return prisma.practiceSet.findFirst({
    where: { id: setId, courseId, isPublished: true, course: enrolledStudent(studentId) },
    include: {
      items: {
        orderBy: [{ order: "asc" }, { createdAt: "asc" }],
        include: { reviews: { where: { studentId }, select: reviewSelect } },
      },
    },
  });
}

/** Practice per course for a parent: only courses the child has practised on. */
export async function practiceForChild(childUserId: string, now: Date) {
  const student = await prisma.student.findUnique({ where: { userId: childUserId }, select: { id: true } });
  if (!student) return [];
  const courses = await prisma.course.findMany({
    where: {
      ...enrolledStudent(student.id),
      practiceSets: { some: { isPublished: true, items: { some: { reviews: { some: { studentId: student.id } } } } } },
    },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      practiceSets: {
        where: { isPublished: true },
        select: { items: { select: { id: true, reviews: { where: { studentId: student.id }, select: reviewSelect } } } },
      },
    },
  });
  // Weak spots too (contracts/practice.md, Draft 3): the student's own, from released marks only.
  const weak = await Promise.all(courses.map((c) => practiceFocusForStudent(c.id, student.id).then((f) => f.weak)));
  return courses.map((c, k) => {
    const items = c.practiceSets.flatMap((s) => s.items);
    return { id: c.id, name: c.name, summary: summarise(items, items.flatMap((i) => i.reviews), now), weak: weak[k] };
  });
}

/**
 * A student's weak spots on each course, for a tutor (contracts/practice.md,
 * Draft 3). Only courses with practice on, and only courses that have some;
 * null when none of their courses has practice on.
 */
export async function weakSpotsForStaff(studentId: string, courses: ReadonlyArray<{ id: string; name: string }>) {
  const out: Array<{ id: string; name: string; weak: Awaited<ReturnType<typeof practiceFocusForStudent>>["weak"] }> = [];
  let any = false;
  for (const c of courses) {
    if (!(await hasPractice(c.id))) continue;
    any = true;
    const { weak } = await practiceFocusForStudent(c.id, studentId);
    if (weak.length) out.push({ ...c, weak });
  }
  return any ? out : null;
}

/**
 * Adaptive practice for one student on a course (contracts/practice.md,
 * Draft 2): their weakest topics, and every published question with their
 * progress on it. Evidence is their practice answers and their released
 * test marks only.
 */
export async function practiceFocusForStudent(courseId: string, studentId: string) {
  const [sets, grades] = await Promise.all([
    prisma.practiceSet.findMany({
      where: { courseId, isPublished: true, items: { some: {} } },
      orderBy: { createdAt: "asc" },
      select: {
        items: {
          orderBy: [{ order: "asc" }, { createdAt: "asc" }],
          select: { id: true, order: true, topics: true, data: true, bankQuestionId: true, reviews: { where: { studentId }, select: { ...reviewSelect, lastShare: true } } },
        },
      },
    }),
    prisma.questionGrade.findMany({
      where: {
        questionId: { not: null },
        outOf: { gt: 0 },
        testSubmission: {
          is: { studentId, test: { is: { courseId } }, OR: [{ status: "GRADED" }, { test: { is: { releaseAutoMarksToStudent: true } } }] },
        },
      },
      select: { questionId: true, score: true, outOf: true },
      take: 2000,
    }),
  ]);
  const questionIds = [...new Set(grades.map((g) => g.questionId!))];
  const questions = questionIds.length
    ? await prisma.testQuestion.findMany({
        where: { id: { in: questionIds } },
        select: { id: true, topics: true, parent: { select: { topics: true, parent: { select: { topics: true } } } } },
      })
    : [];
  const topicsOf = new Map(
    questions.map((q) => [q.id, { topics: q.topics, parentTopics: q.parent?.topics.length ? q.parent.topics : (q.parent?.parent?.topics ?? []) }]),
  );

  const items = sets.flatMap((s, setOrder) => s.items.map((i) => ({ ...i, setOrder, key: i.bankQuestionId })));
  const reviews = items.flatMap((i) => i.reviews);
  const evidence = [
    ...practiceEvidence(items, reviews),
    ...testEvidence(grades.flatMap((g) => {
      const t = topicsOf.get(g.questionId!);
      return t ? [{ score: g.score, outOf: g.outOf, ...t }] : [];
    })),
  ];
  return { items, reviews, weak: weakTopics(topicStrengths(evidence)) };
}
