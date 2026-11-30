/**
 * /dashboard/tutor-tests/[id]/edit — tutor edits an existing test.
 *
 * Server Component. Verifies ownership, loads the test tree, converts it
 * into the EditorQuestion shape the form expects (client-side clientIds
 * generated as `id:${dbId}` so React keys stay stable during editing),
 * then renders <TestForm> in edit mode.
 */

import { notFound, redirect } from "next/navigation";

import { auth } from "@/lib/auth";

import { listCoursesByTutorId } from "@/features/courses/queries";
import {
  getTestDetailById,
  testBelongsToTutor,
  type TestDetail,
} from "@/features/assessments/queries";
import { TestForm } from "@/features/assessments/components/test-form";
import { loadTestFingerprint } from "@/features/assessments/lib/test-fingerprint";
import { readRubric } from "@/features/assessments/lib/rubric";
import { ExportTestButton } from "@/features/assessments/components/export-test-button";
import { PageMessage } from "@/components/shell/page-frame";
import { TestFrame, testRoutes } from "@/features/assessments/components/test-frame";
import type {
  EditorQuestion,
  EditorQuestionType,
} from "@/features/assessments/components/test-question-editor";
import { prisma } from "@/lib/db";
import { getViewer } from "@/lib/viewer";
import { aiHelpForTests } from "@/features/courses/ai-help";
import { getCourseScope } from "@/features/courses/course-access";
import { courseRoutes } from "@/features/courses/components/course-frame";
import { hasService } from "@/features/billing/services";
import { isBillingEnabled } from "@/features/billing/errors";
import { AiMarkingSwitch } from "@/features/assessments/components/ai-marking-switch";

interface PageProps {
  params: Promise<{ id: string }>;
}

/** Drafting questions with AI can take a minute. */
export const maxDuration = 120;

export const metadata = { title: "Edit test" };

/** Build the editor tree from Prisma's flat questions payload. */
function buildEditorTree(all: TestDetail["questions"]): EditorQuestion[] {
  const byParent = new Map<string | null, TestDetail["questions"]>();
  for (const q of all) {
    const key = q.parentId ?? null;
    const list = byParent.get(key);
    if (list) list.push(q);
    else byParent.set(key, [q]);
  }
  for (const list of byParent.values()) {
    list.sort(
      (a, b) =>
        (a.order ?? 0) - (b.order ?? 0) ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    );
  }
  function build(parentId: string | null): EditorQuestion[] {
    const direct = byParent.get(parentId) ?? [];
    return direct.map((q) => ({
      clientId: `id:${q.id}`,
      question: q.question,
      type: q.type as EditorQuestionType,
      points: q.points,
      options: q.options,
      answer: q.answer,
      language: q.language,
      // Prisma stores matchPairs as unknown JSON — coerce to the array
      // shape the editor expects, falling back to empty when null.
      matchPairs: Array.isArray(q.matchPairs)
        ? (q.matchPairs as Array<{ left: string; right: string }>)
        : [],
      reorderItems: q.reorderItems,
      blankCount: q.blankCount,
      mathMode: q.mathMode ?? null,
      rubric: readRubric(q.rubric),
      topics: q.topics,
      bankQuestionId: q.bankQuestionId,
      subQuestions: build(q.id),
    }));
  }
  return build(null);
}

export default async function EditTestPage({ params }: PageProps) {
  const { id: testId } = await params;

  const session = await auth();
  if (!session?.user) redirect("/");
  if (session.user.role !== "TUTOR") redirect("/dashboard");

  const scope = await getCourseScope(session.user.id);

  const owns = await testBelongsToTutor(testId, scope);
  if (!owns) {
    return (
      <PageMessage breadcrumb={[{ label: "Tests", href: testRoutes.list }, { label: "Test" }]}>
        Only staff who teach or manage this test&apos;s course can open this page.
      </PageMessage>
    );
  }

  // Fingerprint first: if a save lands between the two reads, the editor
  // holds the older fingerprint and the next save is refused rather than
  // silently overwriting.
  const baseFingerprint = await loadTestFingerprint(prisma, testId);
  const [test, courses] = await Promise.all([
    getTestDetailById(testId),
    listCoursesByTutorId(scope),
  ]);
  if (!test) notFound();

  // AI-suggested marks (#150) need the course's `ai-marking` service (Pro).
  const viewer = await getViewer();
  const aiAvailable = viewer ? await hasService(viewer, test.courseId, "ai-marking") : false;
  // The Plus question bank, per course (contracts/question-bank.md).
  const withBank = viewer ? await Promise.all(courses.map(async (c) => ((await hasService(viewer, c.id, "question-bank")) ? c.id : null))) : [];
  const bank = new Set(withBank.filter(Boolean));
  // AI help for tutors (Plus), per course.
  const ai = await aiHelpForTests(viewer, courses.map((c) => c.id));

  const editorQuestions = buildEditorTree(test.questions);

  return (
    <TestFrame test={test} page="Questions" type="editor" actions={<ExportTestButton testId={test.id} />}>
      {/* "Preview as student" lives in the form's save bar: it saves
          first, so the preview always shows the latest edits. */}
      <h1 className="sr-only">Edit {test.title}</h1>
      <TestForm
        extraSettings={
          <AiMarkingSwitch
            testId={test.id}
            initialOn={test.aiMarking}
            available={aiAvailable}
            servicesHref={isBillingEnabled() ? courseRoutes.services(test.courseId) : null}
          />
        }
        courses={courses.map((c) => ({ id: c.id, name: c.name, curriculum: { curriculum: c.curriculum, subject: c.subject, gradeLevel: c.gradeLevel }, questionBank: bank.has(c.id), ai: ai.get(c.id) ?? null }))}
        defaultValues={{
          id: test.id,
          title: test.title,
          description: test.description,
          courseId: test.courseId,
          dueDate: test.dueDate,
          timeLimit: test.timeLimit,
          totalPoints: test.totalPoints,
          isActive: test.isActive,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          releaseAutoMarksToStudent: (test as any).releaseAutoMarksToStudent ?? false,
          preTestInstructions: test.preTestInstructions,
          memoFileUrls: test.memoFileUrls,
          paperFileUrls: test.paperFileUrls,
          paperRightsConfirmed: Boolean(test.paperRightsAt),
          labelScheme: test.labelScheme,
          questions: editorQuestions,
          baseFingerprint: baseFingerprint ?? undefined,
        }}
      />
    </TestFrame>
  );
}
