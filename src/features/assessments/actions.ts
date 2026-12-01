/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Assessment (Test) Server Actions — typed mutations callable from forms.
 *
 * Replace the legacy /api/tests + /api/test-submission + /api/grades routes.
 *
 * Side-effects preserved from the legacy routes:
 *   - createTest:  emits TEST_CREATED when isActive (no notification on draft).
 *   - updateTest:  emits TEST_UPDATED when isActive.
 *   - deleteTest:  emits TEST_DELETED unconditionally.
 *   - submitTest:  flips submission status + writes TEST_COMPLETED activity log.
 *   - gradeTest:   upserts Grade + replaces QuestionGrades + emits TEST_GRADED.
 *
 * The TestQuestion tree is created in one Prisma transaction. Sub-questions
 * are stored via the self-relation parentId; we walk the input tree depth
 * first, creating each level then recursing with the freshly-minted id as
 * the parent for the next level.
 */

"use server";

import { revalidatePath } from "next/cache";

import { Prisma } from "@/generated/prisma";

import { prisma } from "@/lib/db";
import { courseAccessSelect, enrollmentFor } from "@/features/courses/lib/tenancy-where";
import {
  studentActionClient,
  tutorActionClient,
  tutorReadActionClient,
} from "@/lib/safe-action";
import { UserError } from "@/lib/user-error";
import { emitNotification, notifyHandIn } from "@/features/notifications/server";
import { getExtraTime } from "./accommodations";
import { closedToStart, startDecision } from "./lib/attempt-deadline";
import { autoGradeSubmission } from "./lib/auto-grade";
import { checkMaths } from "./lib/maths-check";
import { criterionMarksToStore, readRubric, rubricToStore, rubricTotal } from "./lib/rubric";
import { topicsToStore } from "@/features/courses/lib/curriculum";
import { hasService } from "@/features/billing/services";
import { getViewer } from "@/lib/viewer";
import { loadTestFingerprint, STALE_TEST_MESSAGE } from "./lib/test-fingerprint";

import {
  CreateTestWithQuestionsSchema,
  DeleteTestSchema,
  GradeTestSubmissionSchema,
  StartTestSubmissionSchema,
  SaveTestAnswersDraftSchema,
  SubmitTestAnswersSchema,
  UpdateTestWithQuestionsSchema,
  type CreateTestQuestionTree,
} from "./schemas";

/* ------------------------------------------------------------------------- */
/* Question tree helper                                                       */
/* ------------------------------------------------------------------------- */

/**
 * Insert a question tree under a test. Walks the tree depth-first; for each
 * level we create rows with the inherited parentId, then recurse using
 * each new row's id as the parent for the next level.
 *
 * Runs inside a Prisma transaction (caller passes the tx client) so the
 * whole tree commits or rolls back atomically.
 */
async function createQuestionTree(
  tx: Prisma.TransactionClient,
  testId: string,
  nodes: CreateTestQuestionTree[],
  parentId: string | null = null,
): Promise<void> {
  for (const node of nodes) {
    const created = await tx.testQuestion.create({
      data: {
        testId,
        parentId,
        order: node.order ?? null,
        question: node.question,
        // Cast: NONE was added to the Zod enum; Prisma client needs
        // `npx prisma generate` to pick it up. Once regenerated this cast
        // becomes a no-op.
        type: node.type as Parameters<typeof tx.testQuestion.create>[0]["data"]["type"],
        points: node.points,
        options: node.options ?? [],
        answer:
          node.answer === undefined
            ? Prisma.JsonNull
            : (node.answer as Prisma.InputJsonValue),
        language: node.language ?? null,
        matchPairs:
          node.matchPairs === undefined
            ? Prisma.JsonNull
            : (node.matchPairs as Prisma.InputJsonValue),
        reorderItems: node.reorderItems ?? [],
        blankCount: node.blankCount ?? null,
        mathMode: node.type === "MATH_EXPRESSION" ? node.mathMode ?? "EQUIVALENT" : null,
        ...rubricColumns(node),
        topics: topicsToStore(node.topics),
        bankQuestionId: node.bankQuestionId ?? null,
      },
      select: { id: true },
    });

    if (node.subQuestions && node.subQuestions.length > 0) {
      await createQuestionTree(tx, testId, node.subQuestions, created.id);
    }
  }
}

/**
 * The rubric to store (written types only) and, with one, the points it
 * sets: the question is worth its criteria's total (lib/rubric.ts).
 */
function rubricColumns(node: CreateTestQuestionTree) {
  const rubric = rubricToStore(node.type, node.rubric);
  return rubric
    ? { rubric: rubric as Prisma.InputJsonValue, points: rubricTotal(rubric) }
    : { rubric: Prisma.JsonNull };
}

/**
 * Diff-based upsert for a test's question tree.
 *
 *   - Walks the incoming tree depth-first.
 *   - When a node carries an `id` (from the editor's "id:<dbId>"
 *     clientId prefix), UPDATE that row in place — keeping the DB id
 *     stable so student answers keyed by that id remain linked.
 *   - When a node lacks an `id`, CREATE a new row.
 *   - After the walk, DELETE any pre-existing question row whose id
 *     wasn't in the incoming set. That covers questions the tutor
 *     removed from the editor.
 *
 * Runs inside the same transaction as the surrounding update, so a
 * partial failure rolls the whole tree back.
 */
async function upsertQuestionTree(
  tx: Prisma.TransactionClient,
  testId: string,
  nodes: CreateTestQuestionTree[],
): Promise<void> {
  // Collect all incoming ids across the tree first so we can compute the
  // "to-delete" set at the end without re-walking.
  const keptIds = new Set<string>();
  function collectIds(list: CreateTestQuestionTree[]): void {
    for (const n of list) {
      if (n.id) keptIds.add(n.id);
      if (n.subQuestions && n.subQuestions.length > 0) collectIds(n.subQuestions);
    }
  }
  collectIds(nodes);

  // Recursive walk that either updates in place or creates fresh, then
  // recurses into subQuestions with the freshly-known parent id.
  async function walk(
    list: CreateTestQuestionTree[],
    parentId: string | null,
  ): Promise<void> {
    for (const node of list) {
      const data = {
        testId,
        parentId,
        order: node.order ?? null,
        question: node.question,
        type: node.type,
        points: node.points,
        options: node.options ?? [],
        answer:
          node.answer === undefined
            ? Prisma.JsonNull
            : (node.answer as Prisma.InputJsonValue),
        language: node.language ?? null,
        matchPairs:
          node.matchPairs === undefined
            ? Prisma.JsonNull
            : (node.matchPairs as Prisma.InputJsonValue),
        reorderItems: node.reorderItems ?? [],
        blankCount: node.blankCount ?? null,
        mathMode: node.type === "MATH_EXPRESSION" ? node.mathMode ?? "EQUIVALENT" : null,
        ...rubricColumns(node),
        topics: topicsToStore(node.topics),
        bankQuestionId: node.bankQuestionId ?? null,
      };

      let currentId: string;
      if (node.id) {
        // Verify the id belongs to this test before updating — protects
        // against forged ids from a bad payload.
        const existing = await tx.testQuestion.findFirst({
          where: { id: node.id, testId },
          select: { id: true },
        });
        if (existing) {
          const updated = await tx.testQuestion.update({
            where: { id: node.id },
            data,
            select: { id: true },
          });
          currentId = updated.id;
        } else {
          const created = await tx.testQuestion.create({
            data,
            select: { id: true },
          });
          currentId = created.id;
          keptIds.add(created.id);
        }
      } else {
        const created = await tx.testQuestion.create({
          data,
          select: { id: true },
        });
        currentId = created.id;
        keptIds.add(created.id);
      }

      if (node.subQuestions && node.subQuestions.length > 0) {
        await walk(node.subQuestions, currentId);
      }
    }
  }
  await walk(nodes, null);

  // Sweep: delete any question this test used to have that wasn't in the
  // incoming tree. QuestionGrade / UploadedFile rows cascade via Prisma
  // relations, so student answers for those specific questions are
  // dropped — which is the semantic the tutor asked for by removing
  // the question.
  await tx.testQuestion.deleteMany({
    where: { testId, id: { notIn: Array.from(keptIds) } },
  });
}

/* ------------------------------------------------------------------------- */
/* createTest                                                                 */
/* ------------------------------------------------------------------------- */

/** Ids (or "new") of every MATH_EXPRESSION node in the tree. */
function mathsNodeIds(nodes: CreateTestQuestionTree[], out: string[] = []): string[] {
  for (const n of nodes) {
    if (n.type === "MATH_EXPRESSION") out.push(n.id ?? "new");
    if (n.subQuestions?.length) mathsNodeIds(n.subQuestions, out);
  }
  return out;
}

/**
 * Maths-expression questions are part of the Plus `math-input` service.
 * Adding one needs the service on the course; ones the test already has
 * stay editable if the plan changes.
 */
async function assertMathsAllowed(courseId: string, nodes: CreateTestQuestionTree[], alreadyMaths: Set<string>) {
  const added = mathsNodeIds(nodes).filter((id) => !alreadyMaths.has(id));
  if (added.length === 0) return;
  const viewer = await getViewer();
  if (!viewer || !(await hasService(viewer, courseId, "math-input"))) {
    throw new Error("Maths-expression questions are part of the Plus plan for this course");
  }
}

/**
 * A past paper's files (contracts/past-papers.md). Adding a paper needs the
 * tutor's tick that they may use it; Nexa keeps who ticked it and when.
 * Removing every paper file makes it an ordinary test again.
 */
function paperData(
  urls: string[],
  confirmed: boolean | undefined,
  existing: { paperFileUrls: string[]; paperRightsByUserId: string | null; paperRightsAt: Date | null } | null,
  userId: string,
) {
  const files = [...new Set(urls)];
  if (files.some((u) => !/\.pdf(\?|$)/i.test(new URL(u).pathname))) {
    throw new UserError("Upload the paper as a PDF.");
  }
  if (!files.length) return { paperFileUrls: [], paperRightsByUserId: null, paperRightsAt: null };
  const added = files.filter((u) => !existing?.paperFileUrls.includes(u));
  if (!added.length && existing?.paperRightsAt) {
    return { paperFileUrls: files, paperRightsByUserId: existing.paperRightsByUserId, paperRightsAt: existing.paperRightsAt };
  }
  if (!confirmed) {
    throw new UserError("Tick that you may use this paper with your students before you save it.");
  }
  return { paperFileUrls: files, paperRightsByUserId: userId, paperRightsAt: new Date() };
}

export const createTest = tutorActionClient
  .schema(CreateTestWithQuestionsSchema)
  .action(async ({ parsedInput, ctx }) => {
    // Ownership: the tutor must own the course this test is for.
    const course = await prisma.course.findUnique({
      where: { id: parsedInput.courseId },
      select: { id: true, ...courseAccessSelect(ctx.session.user.email) },
    });
    if (!course) throw new Error("Course not found");
    if (!managesCourse(await getCourseScope(ctx.session.user.id), course)) {
      throw new Error("You don't own this course");
    }
    await assertMathsAllowed(course.id, parsedInput.questions, new Set());

    const created = await prisma.$transaction(async (tx) => {
      const test = await tx.test.create({
        data: {
          title: parsedInput.title,
          description: parsedInput.description,
          preTestInstructions: parsedInput.preTestInstructions,
          courseId: parsedInput.courseId,
          dueDate: parsedInput.dueDate,
          timeLimit: parsedInput.timeLimit,
          totalPoints: parsedInput.totalPoints,
          isActive: parsedInput.isActive,
          // Cast lets us write the new column before `prisma generate`
          // picks it up in the DB client's TS types.
          ...({ releaseAutoMarksToStudent: parsedInput.releaseAutoMarksToStudent } as Record<string, unknown>),
          memoFileUrls: parsedInput.memoFileUrls,
          labelScheme: parsedInput.labelScheme,
          ...paperData(parsedInput.paperFileUrls, parsedInput.paperRightsConfirmed, null, ctx.session.user.id),
        },
        select: { id: true, title: true, courseId: true, isActive: true },
      });

      if (parsedInput.questions.length > 0) {
        await createQuestionTree(tx, test.id, parsedInput.questions);
      }

      return test;
    });

    if (created.isActive) {
      await emitNotification(
        {
          title: "New test",
          message: `"${created.title}" is ready to take. Open it to see when it's due.`,
          link: `/dashboard/tests/${created.id}`,
          type: "TEST_CREATED",
          priority: "NORMAL",
          courseId: created.courseId,
        },
        { revalidate: false },
      );
    }

    revalidatePath("/dashboard/tutor-tests");
    revalidatePath(`/dashboard/courses/${created.courseId}`);
    revalidatePath("/dashboard/tests");
    revalidatePath("/dashboard/notifications");
    revalidatePath("/dashboard");

    return { id: created.id, courseId: created.courseId };
  });

/* ------------------------------------------------------------------------- */
/* updateTest                                                                 */
/* ------------------------------------------------------------------------- */

export const updateTest = tutorActionClient
  .schema(UpdateTestWithQuestionsSchema)
  .action(async ({ parsedInput, ctx }) => {
    const existing = await prisma.test.findUnique({
      where: { id: parsedInput.id },
      include: { course: { select: { id: true, ...courseAccessSelect(ctx.session.user.email) } } },
    });
    if (!existing) throw new Error("Test not found");
    if (!managesCourse(await getCourseScope(ctx.session.user.id), existing.course)) {
      throw new Error("You don't own this test");
    }
    if (parsedInput.questions !== undefined) {
      const existingMaths = await prisma.testQuestion.findMany({
        where: { testId: parsedInput.id, type: "MATH_EXPRESSION" },
        select: { id: true },
      });
      await assertMathsAllowed(existing.course.id, parsedInput.questions, new Set(existingMaths.map((q) => q.id)));
    }

    const data: Prisma.TestUpdateInput = {};
    if (parsedInput.title !== undefined) data.title = parsedInput.title;
    if (parsedInput.description !== undefined) data.description = parsedInput.description;
    if (parsedInput.preTestInstructions !== undefined)
      data.preTestInstructions = parsedInput.preTestInstructions;
    if (parsedInput.dueDate !== undefined) data.dueDate = parsedInput.dueDate;
    if (parsedInput.timeLimit !== undefined) data.timeLimit = parsedInput.timeLimit;
    if (parsedInput.totalPoints !== undefined) data.totalPoints = parsedInput.totalPoints;
    if (parsedInput.isActive !== undefined) data.isActive = parsedInput.isActive;
    if (parsedInput.releaseAutoMarksToStudent !== undefined) {
      // Cast: field exists in prisma/schema.prisma but the generated
      // client won't type-check the property until `prisma generate` runs.
      (data as Record<string, unknown>).releaseAutoMarksToStudent =
        parsedInput.releaseAutoMarksToStudent;
    }
    if (parsedInput.memoFileUrls !== undefined) data.memoFileUrls = parsedInput.memoFileUrls;
    if (parsedInput.labelScheme !== undefined) data.labelScheme = parsedInput.labelScheme;
    if (parsedInput.paperFileUrls !== undefined) {
      Object.assign(data, paperData(parsedInput.paperFileUrls, parsedInput.paperRightsConfirmed, existing, ctx.session.user.id));
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (parsedInput.baseFingerprint) {
        // Lock the row so two saves can't both pass the check, then refuse
        // the save if the test changed since this editor loaded it.
        await tx.$executeRaw`SELECT 1 FROM "Test" WHERE id = ${parsedInput.id} FOR UPDATE`;
        const current = await loadTestFingerprint(tx, parsedInput.id);
        if (current !== parsedInput.baseFingerprint) {
          throw new Error(STALE_TEST_MESSAGE);
        }
      }

      const t = await tx.test.update({
        where: { id: parsedInput.id },
        data,
        select: { id: true, title: true, courseId: true, isActive: true },
      });

      if (parsedInput.questions !== undefined) {
        // Diff-based upsert. Prior implementation wiped every question row
        // on every edit, which meant question IDs churned and any student
        // answers keyed by the old IDs became orphaned — the review page
        // then showed "No answer recorded" even though the JSON payload
        // was intact in the DB. This preserves the id when the editor
        // sends one back (`id:<dbId>` in clientId round-trips through
        // schemas.ts as CreateTestQuestionTree.id).
        await upsertQuestionTree(tx, t.id, parsedInput.questions);
      }

      return t;
    });

    // `notifyStudents: false` is the tutor saving on the way to the student
    // preview — a checkpoint, not an announcement.
    if (updated.isActive && parsedInput.notifyStudents !== false) {
      await emitNotification(
        {
          // A draft students never saw is new to them.
          title: existing.isActive ? "Test changed" : "New test",
          message: existing.isActive
            ? `Your tutor changed "${updated.title}". Open it to see what's new.`
            : `"${updated.title}" is ready to take. Open it to see when it's due.`,
          link: `/dashboard/tests/${updated.id}`,
          type: "TEST_UPDATED",
          priority: "NORMAL",
          courseId: updated.courseId,
        },
        { revalidate: false },
      );
    }

    revalidatePath("/dashboard/tutor-tests");
    revalidatePath(`/dashboard/tutor-tests/${updated.id}/edit`);
    revalidatePath(`/dashboard/courses/${updated.courseId}`);
    revalidatePath("/dashboard/tests");
    revalidatePath("/dashboard/notifications");

    return { id: updated.id, courseId: updated.courseId };
  });

/* ------------------------------------------------------------------------- */
/* deleteTest                                                                 */
/* ------------------------------------------------------------------------- */

export const deleteTest = tutorActionClient
  .schema(DeleteTestSchema)
  .action(async ({ parsedInput, ctx }) => {
    const existing = await prisma.test.findUnique({
      where: { id: parsedInput.id },
      include: { course: { select: { id: true, ...courseAccessSelect(ctx.session.user.email) } } },
    });
    if (!existing) throw new Error("Test not found");
    if (!managesCourse(await getCourseScope(ctx.session.user.id), existing.course)) {
      throw new Error("You don't own this test");
    }

    const courseId = existing.course.id;
    const title = existing.title;

    await prisma.test.delete({ where: { id: parsedInput.id } });

    await emitNotification(
      {
        title: "Test removed",
        message: `"${title}" was removed. You don't need to take it.`,
        type: "TEST_DELETED",
        priority: "NORMAL",
        courseId,
      },
      { revalidate: false },
    );

    revalidatePath("/dashboard/tutor-tests");
    revalidatePath(`/dashboard/courses/${courseId}`);
    revalidatePath("/dashboard/tests");
    revalidatePath("/dashboard/notifications");

    return { id: parsedInput.id, courseId };
  });

/* ------------------------------------------------------------------------- */
/* startTestSubmission                                                        */
/* ------------------------------------------------------------------------- */

/**
 * Begin a fresh test attempt for the calling student. Idempotent — if the
 * student already has an IN_PROGRESS row, returns it instead of creating
 * a duplicate.
 */
export const startTestSubmission = studentActionClient
  .schema(StartTestSubmissionSchema)
  .action(async ({ parsedInput, ctx }) => {
    const student = await prisma.student.findUnique({
      where: { email: ctx.session.user.email },
      select: { id: true },
    });
    if (!student) throw new Error("Student profile not found");

    // Enrolment + active check.
    const test = await prisma.test.findUnique({
      where: { id: parsedInput.testId },
      select: {
        id: true,
        isActive: true,
        dueDate: true,
        courseId: true,
        course: { select: { enrollments: enrollmentFor(student.id) } },
      },
    });
    if (!test) throw new Error("Test not found");
    if (!test.isActive) throw new Error("Test is not currently available");
    if (test.course.enrollments.length === 0) {
      throw new Error("You're not enrolled in this course");
    }

    const extra = await getExtraTime(test.courseId, student.id);
    const submission = await prisma.$transaction(async (tx) => {
      // One learner, one test, one at a time: two clicks (or two tabs) at
      // once would otherwise both find nothing and make two attempts.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`start-test:${student.id}:${test.id}`}))`;
      const attempts = await tx.testSubmission.findMany({
        where: { studentId: student.id, testId: test.id },
        select: { id: true, status: true },
      });
      switch (startDecision(attempts.map((a) => a.status), closedToStart(test.dueDate, Date.now()))) {
        // An attempt already begun carries on: the runner submits it with its answers.
        case "resume":
          return attempts.find((a) => a.status === "IN_PROGRESS")!;
        case "handedIn":
          throw new UserError("You've already handed this test in. Ask your tutor if you need another try.");
        // A new attempt now would be submitted empty at once.
        case "closed":
          throw new UserError("This test has closed, so it can't be started any more. Ask your tutor if you missed it.");
        case "new":
          // The student's extra time goes onto the attempt, so the clock and
          // the auto-submit job read one row (lib/attempt-deadline.ts).
          return tx.testSubmission.create({
            data: {
              studentId: student.id, testId: test.id, startedAt: new Date(), status: "IN_PROGRESS",
              answers: Prisma.JsonNull, ...extra,
            },
            select: { id: true },
          });
      }
    });

    revalidatePath(`/dashboard/tests/${test.id}`);

    return { id: submission.id, testId: test.id };
  });

/* ------------------------------------------------------------------------- */
/* submitTestAnswers                                                          */
/* ------------------------------------------------------------------------- */

/**
 * Final submission — flips the row to SUBMITTED, stamps submittedAt, writes
 * a TEST_COMPLETED activity log, and emits a TEST_DUE notification linking
 * back to the review page. Tutor grades from there.
 */
export const submitTestAnswers = studentActionClient
  .schema(SubmitTestAnswersSchema)
  .action(async ({ parsedInput, ctx }) => {
    const student = await prisma.student.findUnique({
      where: { email: ctx.session.user.email },
      select: { id: true },
    });
    if (!student) throw new Error("Student profile not found");

    const submission = await prisma.testSubmission.findUnique({
      where: { id: parsedInput.submissionId },
      include: { test: { select: { id: true, title: true, courseId: true } } },
    });
    if (!submission) throw new Error("Submission not found");
    if (submission.studentId !== student.id) {
      throw new Error("This submission isn't yours");
    }
    if (submission.status === "SUBMITTED" || submission.status === "GRADED") {
      throw new Error("This submission has already been submitted");
    }

    const updated = await prisma.testSubmission.update({
      where: { id: submission.id },
      data: {
        status: "SUBMITTED",
        submittedAt: new Date(),
        answers: parsedInput.answers as Prisma.InputJsonValue,
      },
      select: { id: true },
    });

    // If the tutor turned on "release auto-marks to students", run the
    // pure auto-grader against the tutor-supplied answer keys and write
    // QuestionGrades + an overall Grade in one transaction. Subjective
    // questions (ESSAY, CODE, FILE_UPLOAD, un-keyed SHORT_ANSWER) are
    // left for the tutor to grade manually via GradingForm.
    // Cast: `releaseAutoMarksToStudent` is a new field; the Prisma
    // client needs `npx prisma generate` to pick it up. Until then read
    // via a widened type so tsc stays happy.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const testForAuto = await prisma.test.findUnique({
      where: { id: submission.test.id },
      select: { releaseAutoMarksToStudent: true } as any,
    }) as unknown as { releaseAutoMarksToStudent?: boolean } | null;

    if (testForAuto?.releaseAutoMarksToStudent) {
      const questions = await prisma.testQuestion.findMany({
        where: { testId: submission.test.id },
        select: {
          id: true,
          parentId: true,
          order: true,
          type: true,
          points: true,
          options: true,
          answer: true,
          matchPairs: true,
          reorderItems: true,
          blankCount: true,
          mathMode: true,
        },
      });

      const rawAnswers =
        parsedInput.answers &&
        typeof parsedInput.answers === "object" &&
        !Array.isArray(parsedInput.answers)
          ? (parsedInput.answers as Record<string, unknown>)
          : {};

      const { grades, autoScore, autoOutOf, pendingCount } = autoGradeSubmission(
        questions,
        rawAnswers,
        { checkMaths },
      );

      if (grades.length > 0) {
        await prisma.$transaction(async (tx) => {
          // Replace any existing QuestionGrades so re-submits don't
          // accumulate stale rows.
          await tx.questionGrade.deleteMany({
            where: { testSubmissionId: submission.id },
          });
          await tx.questionGrade.createMany({
            data: grades.map((g) => ({
              questionId: g.questionId,
              score: g.score,
              outOf: g.outOf,
              feedback: g.feedback,
              testSubmissionId: submission.id,
            })),
          });

          // Upsert overall Grade with the auto-total. If pendingCount > 0
          // the outOf reflects only auto-graded questions; tutor grading
          // will bump it up when they add manual scores.
          await tx.grade.upsert({
            where: { testSubmissionId: submission.id },
            update: {
              score: autoScore,
              outOf: autoOutOf,
              updatedAt: new Date(),
            },
            create: {
              studentId: student.id,
              courseId: submission.test.courseId,
              type: "TEST",
              title: submission.test.title,
              score: autoScore,
              outOf: autoOutOf,
              finalComments:
                pendingCount > 0
                  ? `${pendingCount} question${pendingCount === 1 ? "" : "s"} still to be marked by a tutor.`
                  : null,
              testSubmissionId: submission.id,
            },
          });

          // Flip status to GRADED only when nothing is pending; otherwise
          // keep SUBMITTED so the tutor knows subjective bits still need
          // attention.
          if (pendingCount === 0) {
            await tx.testSubmission.update({
              where: { id: submission.id },
              data: {
                status: "GRADED",
                score: autoScore,
              },
            });
          } else {
            await tx.testSubmission.update({
              where: { id: submission.id },
              data: { score: autoScore },
            });
          }
        });
      }
    }

    await prisma.activityLog.create({
      data: {
        userId: ctx.session.user.id,
        action: "TEST_COMPLETED",
        targetId: submission.test.id,
      },
    });

    await notifyHandIn({
      kind: "test",
      title: submission.test.title,
      courseId: submission.test.courseId,
      studentId: student.id,
      studentLink: `/dashboard/tests/review/${submission.test.id}`,
      tutorLink: `/dashboard/tutor-tests/submissions/${submission.test.id}/${student.id}`,
    });

    revalidatePath(`/dashboard/tests/${submission.test.id}`);
    revalidatePath(`/dashboard/tests/review/${submission.test.id}`);
    revalidatePath(`/dashboard/courses/${submission.test.courseId}`);
    revalidatePath("/dashboard/notifications");

    return { id: updated.id, testId: submission.test.id };
  });

/* ------------------------------------------------------------------------- */
/* gradeTestSubmission                                                        */
/* ------------------------------------------------------------------------- */

/**
 * Tutor grades a submitted test. Creates or updates the single Grade row
 * for the submission (unique by testSubmissionId) and replaces all
 * QuestionGrade rows. Emits TEST_GRADED to the student.
 */
export const gradeTestSubmission = tutorActionClient
  .schema(GradeTestSubmissionSchema)
  .action(async ({ parsedInput, ctx }) => {
    const submission = await prisma.testSubmission.findUnique({
      where: { id: parsedInput.submissionId },
      include: {
        test: {
          select: {
            id: true,
            title: true,
            courseId: true,
            course: { select: { ...courseAccessSelect(ctx.session.user.email) } },
          },
        },
      },
    });
    if (!submission) throw new Error("Submission not found");
    if (!managesCourse(await getCourseScope(ctx.session.user.id), submission.test.course)) {
      throw new Error("You don't own this test");
    }

    const studentId = submission.studentId;
    // Rubrics of the graded questions, to keep only valid criterion marks.
    const withCriteria = parsedInput.questionGrades.filter((qg) => qg.criteria && qg.questionId).map((qg) => qg.questionId!);
    const rubrics = new Map(
      withCriteria.length
        ? (await prisma.testQuestion.findMany({
            where: { id: { in: withCriteria }, testId: submission.test.id },
            select: { id: true, rubric: true },
          })).map((q) => [q.id, readRubric(q.rubric)])
        : [],
    );
    const result = await prisma.$transaction(async (tx) => {
      // Upsert the course-level Grade row.
      const grade = await tx.grade.upsert({
        where: { testSubmissionId: submission.id },
        update: {
          score: parsedInput.score,
          outOf: parsedInput.outOf,
          finalComments: parsedInput.feedback,
          updatedAt: new Date(),
        },
        create: {
          studentId,
          courseId: submission.test.courseId,
          type: "TEST",
          title: submission.test.title,
          score: parsedInput.score,
          outOf: parsedInput.outOf,
          finalComments: parsedInput.feedback,
          testSubmissionId: submission.id,
        },
        select: { id: true },
      });

      // Replace per-question grades for this submission.
      await tx.questionGrade.deleteMany({
        where: { testSubmissionId: submission.id },
      });

      if (parsedInput.questionGrades.length > 0) {
        await tx.questionGrade.createMany({
          data: parsedInput.questionGrades.map((qg) => ({
            questionId: qg.questionId,
            score: qg.score,
            outOf: qg.outOf,
            feedback: qg.feedback,
            criteria: criterionMarksToStore(qg.questionId ? (rubrics.get(qg.questionId) ?? null) : null, qg.criteria, qg.score) ?? Prisma.DbNull,
            testSubmissionId: submission.id,
          })),
        });
      }

      // Mark the submission GRADED + persist the rolled-up score/feedback
      // so the student review page can read it without joining Grade.
      await tx.testSubmission.update({
        where: { id: submission.id },
        data: {
          status: "GRADED",
          score: parsedInput.score,
          feedback: parsedInput.feedback,
        },
      });

      return { gradeId: grade.id };
    });

    await emitNotification(
      {
        title: "Your mark is in",
        message: `You got ${parsedInput.score} out of ${parsedInput.outOf} for "${submission.test.title}".`,
        link: `/dashboard/tests/review/${submission.test.id}`,
        type: "TEST_GRADED",
        priority: "NORMAL",
        studentId,
        courseId: submission.test.courseId,
      },
      { revalidate: false, email: parsedInput.notifyByEmail },
    );

    revalidatePath(`/dashboard/tutor-tests/submissions/${submission.test.id}`);
    revalidatePath(
      `/dashboard/tutor-tests/submissions/${submission.test.id}/${studentId}`,
    );
    revalidatePath(`/dashboard/tests/review/${submission.test.id}`);
    revalidatePath("/dashboard/notifications");

    return { gradeId: result.gradeId, submissionId: submission.id };
  });

/* ------------------------------------------------------------------------- */
/* saveTestAnswersDraft                                                       */
/* ------------------------------------------------------------------------- */

/**
 * Periodic in-progress save while the student is mid-test. Validates that
 * the submission belongs to the calling student and that it's still
 * IN_PROGRESS (refuses to overwrite SUBMITTED / GRADED rows). Doesn't emit
 * notifications or revalidate the bell — this fires on a debounce.
 */
export const saveTestAnswersDraft = studentActionClient
  .schema(SaveTestAnswersDraftSchema)
  .action(async ({ parsedInput, ctx }) => {
    const student = await prisma.student.findUnique({
      where: { email: ctx.session.user.email },
      select: { id: true },
    });
    if (!student) throw new Error("Student profile not found");

    const submission = await prisma.testSubmission.findUnique({
      where: { id: parsedInput.submissionId },
      select: { studentId: true, status: true },
    });
    if (!submission) throw new Error("Submission not found");
    if (submission.studentId !== student.id) {
      throw new Error("This submission isn't yours");
    }
    if (submission.status !== "IN_PROGRESS") {
      throw new Error("This submission is no longer editable");
    }

    await prisma.testSubmission.update({
      where: { id: parsedInput.submissionId },
      data: { answers: parsedInput.answers as Prisma.InputJsonValue },
      select: { id: true },
    });

    return { ok: true };
  });


/* ------------------------------------------------------------------------- */
/* importTest                                                                 */
/* ------------------------------------------------------------------------- */

/**
 * Alias for createTest — exposed as `importTest` so the UI reads cleanly
 * ("import" vs "create") and so we can add pre-flight logging or metric
 * tags without churning the create-test call sites.
 */
export const importTest = createTest;


/* ------------------------------------------------------------------------- */
/* exportTestJson                                                             */
/* ------------------------------------------------------------------------- */

/**
 * Return the full test as an import-schema-shaped JSON string. The tutor
 * downloads it directly from the client; the action just gates on
 * ownership so a tutor can't export somebody else's test.
 */
import { getTestDetailById, testBelongsToTutor } from "./queries";
import { serializeTest } from "./lib/test-io";
import { applyAnswerKey } from "./lib/answer-key-store";
import { z } from "zod";
import { CuidSchema } from "../shared/primitives";
import { getCourseScope } from "@/features/courses/course-access";
import { managesCourse } from "@/features/courses/lib/course-access";

export const exportTestJson = tutorReadActionClient
  .schema(z.object({ id: CuidSchema }))
  .action(async ({ parsedInput, ctx }) => {
    const owns = await testBelongsToTutor(parsedInput.id, await getCourseScope(ctx.session.user.id));
    if (!owns) throw new Error("You don't own this test");

    const test = await getTestDetailById(parsedInput.id);
    if (!test) throw new Error("Test not found");

    const payload = serializeTest(test);
    return {
      filename: `${test.title.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80) || "test"}.json`,
      json: JSON.stringify(payload, null, 2),
    };
  });

/**
 * Every test on a course, for one download to another platform
 * (lib/qti-export.ts builds the cartridge in the browser). Drafts are
 * included only when asked for.
 */
export const exportCourseTests = tutorReadActionClient
  .schema(z.object({ courseId: CuidSchema, drafts: z.boolean().default(false) }))
  .action(async ({ parsedInput, ctx }) => {
    const course = await prisma.course.findUnique({
      where: { id: parsedInput.courseId },
      select: { id: true, name: true, ...courseAccessSelect(ctx.session.user.email) },
    });
    if (!course || !managesCourse(await getCourseScope(ctx.session.user.id), course)) {
      throw new UserError("Choose a course you teach.");
    }
    const ids = await prisma.test.findMany({
      where: { courseId: course.id, ...(parsedInput.drafts ? {} : { isActive: true }) },
      orderBy: { dueDate: "asc" },
      select: { id: true },
      take: 100,
    });
    const tests = [];
    for (const { id } of ids) {
      const t = await getTestDetailById(id);
      if (t) tests.push(serializeTest(t));
    }
    return { courseName: course.name, json: JSON.stringify(tests) };
  });


/* ------------------------------------------------------------------------- */
/* deleteTestSubmission                                                       */
/* ------------------------------------------------------------------------- */

/**
 * Tutor deletes a student's test submission. Ownership gate: the calling
 * tutor must own the test the submission belongs to. Cascade: Prisma
 * relations drop the linked Grade and QuestionGrades (both use onDelete:
 * Cascade in schema.prisma).
 */
export const deleteTestSubmission = tutorActionClient
  .schema(z.object({ id: CuidSchema }))
  .action(async ({ parsedInput, ctx }) => {
    const submission = await prisma.testSubmission.findUnique({
      where: { id: parsedInput.id },
      include: {
        test: {
          select: {
            id: true,
            courseId: true,
            course: { select: { ...courseAccessSelect(ctx.session.user.email) } },
          },
        },
      },
    });
    if (!submission) throw new Error("Submission not found");
    if (!managesCourse(await getCourseScope(ctx.session.user.id), submission.test.course)) {
      throw new Error("You don't own this test");
    }

    await prisma.testSubmission.delete({ where: { id: parsedInput.id } });

    revalidatePath(`/dashboard/tutor-tests/${submission.test.id}/submissions`);
    revalidatePath(`/dashboard/courses/${submission.test.courseId}`);

    return { id: parsedInput.id, testId: submission.test.id };
  });

/* ------------------------------------------------------------------------- */
/* updateTestSubmissionStatus                                                 */
/* ------------------------------------------------------------------------- */

/**
 * Tutor manually flips the status of a submission (e.g. mark LATE, roll
 * back a GRADED submission to SUBMITTED so it re-enters the grading
 * queue). Doesn't touch the Grade row — that's separate.
 */
export const updateTestSubmissionStatus = tutorActionClient
  .schema(
    z.object({
      id: CuidSchema,
      status: z.enum([
        "IN_PROGRESS",
        "SUBMITTED",
        "GRADED",
        "LATE",
        "NOT_SUBMITTED",
        "NOT_STARTED",
      ]),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const submission = await prisma.testSubmission.findUnique({
      where: { id: parsedInput.id },
      include: {
        test: {
          select: {
            id: true,
            courseId: true,
            course: { select: { ...courseAccessSelect(ctx.session.user.email) } },
          },
        },
      },
    });
    if (!submission) throw new Error("Submission not found");
    if (!managesCourse(await getCourseScope(ctx.session.user.id), submission.test.course)) {
      throw new Error("You don't own this test");
    }

    const updated = await prisma.testSubmission.update({
      where: { id: parsedInput.id },
      data: { status: parsedInput.status },
      select: { id: true },
    });

    revalidatePath(
      `/dashboard/tutor-tests/submissions/${submission.test.id}/${submission.studentId}`,
    );
    revalidatePath(`/dashboard/tutor-tests/${submission.test.id}/submissions`);

    return { id: updated.id, status: parsedInput.status };
  });


/* ------------------------------------------------------------------------- */
/* autoGradeSubmissionAction — tutor-triggered manual auto-grade              */
/* ------------------------------------------------------------------------- */

/**
 * Runs the auto-grader against a submission on demand. Useful when the
 * tutor didn't publish with releaseAutoMarksToStudent=true but wants to
 * pre-fill scores from the answer keys anyway before doing subjective
 * grading. Returns the counts so the UI can surface "N auto-marked, M
 * pending".
 */
export const autoGradeSubmissionAction = tutorActionClient
  .schema(z.object({ submissionId: CuidSchema }))
  .action(async ({ parsedInput, ctx }) => {
    const submission = await prisma.testSubmission.findUnique({
      where: { id: parsedInput.submissionId },
      include: {
        test: {
          select: {
            id: true,
            title: true,
            courseId: true,
            course: { select: { ...courseAccessSelect(ctx.session.user.email) } },
          },
        },
      },
    });
    if (!submission) throw new Error("Submission not found");
    if (!managesCourse(await getCourseScope(ctx.session.user.id), submission.test.course)) {
      throw new Error("You don't own this test");
    }

    const questions = await prisma.testQuestion.findMany({
      where: { testId: submission.test.id },
      select: {
        id: true,
        parentId: true,
        order: true,
        type: true,
        points: true,
        options: true,
        answer: true,
        matchPairs: true,
        reorderItems: true,
        blankCount: true,
        mathMode: true,
      },
    });

    const rawAnswers =
      submission.answers &&
      typeof submission.answers === "object" &&
      !Array.isArray(submission.answers)
        ? (submission.answers as Record<string, unknown>)
        : {};

    const { grades, autoScore, autoOutOf, autoCount, pendingCount } =
      autoGradeSubmission(questions, rawAnswers, { checkMaths });

    if (grades.length > 0) {
      await prisma.$transaction(async (tx) => {
        await tx.questionGrade.deleteMany({
          where: { testSubmissionId: submission.id },
        });
        await tx.questionGrade.createMany({
          data: grades.map((g) => ({
            questionId: g.questionId,
            score: g.score,
            outOf: g.outOf,
            feedback: g.feedback,
            testSubmissionId: submission.id,
          })),
        });
        await tx.grade.upsert({
          where: { testSubmissionId: submission.id },
          update: {
            score: autoScore,
            outOf: autoOutOf,
            updatedAt: new Date(),
          },
          create: {
            studentId: submission.studentId,
            courseId: submission.test.courseId,
            type: "TEST",
            title: submission.test.title,
            score: autoScore,
            outOf: autoOutOf,
            finalComments:
              pendingCount > 0
                ? `${pendingCount} question${pendingCount === 1 ? "" : "s"} still to be marked by a tutor.`
                : null,
            testSubmissionId: submission.id,
          },
        });
      });
    }

    revalidatePath(
      `/dashboard/tutor-tests/submissions/${submission.test.id}/${submission.studentId}`,
    );

    return { autoCount, pendingCount, autoScore, autoOutOf };
  });


/* ------------------------------------------------------------------------- */
/* saveTestAnswerKey                                                          */
/* ------------------------------------------------------------------------- */

/**
 * Record the answers a tutor gave in the preview as the test's answer key.
 *
 * The preview renders the student runner verbatim, so the payload arrives
 * in student-answer shape; `answerToKeyPatch` maps each one onto whichever
 * column actually holds the key for that question type (see
 * lib/answer-key.ts — MATCHING and REORDER don't use `answer`).
 *
 * Questions the tutor didn't touch are left alone rather than cleared, so
 * previewing a test to check its rendering can never wipe a memo by
 * accident. An answer that couldn't have come from the question (an option
 * that isn't on the list, a reorder that dropped an item) is refused with
 * the question number, because writing it back would change what students
 * see.
 */
export const saveTestAnswerKey = tutorActionClient
  .schema(
    z.object({
      testId: CuidSchema,
      /** questionId -> the answer the runner produced. */
      answers: z.record(z.string(), z.unknown()),
    }),
  )
  .action(async ({ parsedInput, ctx }) => {
    const owns = await testBelongsToTutor(parsedInput.testId, await getCourseScope(ctx.session.user.id));
    if (!owns) throw new Error("You don't own this test");

    // The write itself lives in lib/answer-key-store.ts so it can be run
    // against a real test outside a request - see
    // scripts/check-answer-key-roundtrip.ts.
    const { updated } = await applyAnswerKey({
      testId: parsedInput.testId,
      answers: parsedInput.answers,
    });

    revalidatePath(`/dashboard/tutor-tests/${parsedInput.testId}/preview`);
    revalidatePath(`/dashboard/tutor-tests/${parsedInput.testId}/edit`);
    revalidatePath("/dashboard/tutor-tests");

    return { updated };
  });
