/**
 * /dashboard/tests/review/[id] — student review of a submitted test.
 *
 * Server Component. Loads the test detail + student's submission + per-
 * question grades. Renders:
 *   1. Back link + course meta + status pill.
 *   2. Score callout (only if a Grade exists; otherwise a "pending" card).
 *   3. Performance summary table (name, submitted-at, auto/pending counts,
 *      total questions, current score).
 *   4. Per-question breakdown with colour-coded status per question:
 *      green = correct, sky = partially correct, red = incorrect,
 *      amber = pending, muted = context.
 *      Student's answer displayed inline; correct answer revealed for
 *      graded questions so the student learns from the mistake.
 *
 * All the section chrome respects the design system (LessonMarkdown for
 * markdown+MathJax, Badge variants for status). No client JS beyond what
 * LessonMarkdown already ships.
 */

import { PageFrame, PageMessage, PageTitle } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AlertTriangle, ArrowRight, CheckCircle2, CircleDot, Clock, ExternalLink, FileText, GraduationCap, Hourglass, Wand2, XCircle } from "lucide-react";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { tutorOf } from "@/features/courses/lib/tenancy-where";
import { toFileAnswers, toFileUploadMemo } from "@/features/assessments/lib/file-answers";
import { labelTree, normalizeScheme } from "@/lib/enum-labels";
import { paperFiles } from "@/features/assessments/lib/answer-sheet";
import { isManuallyMarked } from "@/features/assessments/lib/auto-grade";
import { criterionBreakdown, readRubric } from "@/features/assessments/lib/rubric";
import { questionStatusTone } from "@/features/assessments/lib/review-status";
import { testMarksReleased } from "@/features/grades/lib/release";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import LessonMarkdown from "@/app/components/markdown";
import { AnswerText, MathsAnswerText } from "@/components/content/answer-text";
import { schoolDateFormat } from "@/lib/datetime";

import {
  getTestDetailById,
  getTestSubmissionByStudentAndTest,
} from "@/features/assessments/queries";
import { TonePanel } from "@/components/ui/nexus";

interface PageProps {
  params: Promise<{ id: string }>;
}

const dateFmt = schoolDateFormat({
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export const metadata = { title: "Your test" };

/* ─── Types ────────────────────────────────────────────────────────────── */

type QuestionRow = {
  id: string;
  parentId: string | null;
  order: number | null;
  createdAt: Date;
  type: string;
  question: string;
  points: number;
  options: string[];
  answer: unknown;
  matchPairs: unknown;
  reorderItems: string[];
  blankCount: number | null;
  rubric: unknown;
};

/* ──────────────────────────────────────────────────────────────────────── */

export default async function TestReviewPage({ params }: PageProps) {
  const { id: testId } = await params;

  const session = await auth();
  if (!session?.user) redirect("/");
  if (session.user.role !== "STUDENT") redirect("/dashboard");

  const student = await prisma.student.findUnique({
    where: { email: session.user.email },
    select: { id: true, fullName: true },
  });
  if (!student) {
    return (
      <PageMessage breadcrumb={[{ label: "Tests", href: "/dashboard/tests" }, { label: "Review" }]}>
        This page is for students, and this account isn&apos;t set up as one. If you&apos;re a student, ask your tutor or school to check it.
      </PageMessage>
    );
  }

  const [test, submission] = await Promise.all([
    getTestDetailById(testId),
    getTestSubmissionByStudentAndTest(student.id, testId),
  ]);

  if (!test) notFound();
  if (!submission) {
    return (
      <PageFrame
        type="record"
        width="reading"
        breadcrumb={[
          { label: "Tests", href: "/dashboard/tests" },
          { label: test.course.name, href: `/dashboard/courses/${test.courseId}` },
          { label: test.title },
        ]}
        actions={
          <Button asChild size="sm">
            <Link href={`/dashboard/tests/${test.id}`}>
              Open test
              <ArrowRight aria-hidden className="size-4" />
            </Link>
          </Button>
        }
      >
        <PageTitle
          eyebrow={test.course.name}
          title="You haven't taken this test"
          description="Choose Open test to read the instructions and start."
        />
      </PageFrame>
    );
  }

  // Released, or auto-marks allowed to reach the student.
  const canSeeGrades = testMarksReleased(submission.status, test.releaseAutoMarksToStudent);

  // Per-question grades by questionId. None until they're released, so
  // nothing below (a tint, a label) can give a mark away.
  const qgByQ = new Map(
    canSeeGrades ? submission.questionGrades.map((qg) => [qg.questionId, qg]) : [],
  );
  // Coerce answers JSON into a record.
  const answers: Record<string, unknown> =
    submission.answers &&
    typeof submission.answers === "object" &&
    !Array.isArray(submission.answers)
      ? (submission.answers as Record<string, unknown>)
      : {};

  // Group + sort top-level questions.
  const questions = test.questions as unknown as QuestionRow[];
  const byParent = new Map<string | null, QuestionRow[]>();
  for (const q of questions) {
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
  const topQuestions = byParent.get(null) ?? [];
  const labels = labelTree(
    topQuestions,
    normalizeScheme(test.labelScheme),
    (q) => q.id,
    (q) => byParent.get(q.id) ?? [],
  );

  // Tallies for the summary strip. Walk every gradable node in the tree.
  const stats = { total: 0, answered: 0, autoMarked: 0, pending: 0, correct: 0 };
  function tally(q: QuestionRow) {
    if (q.type !== "NONE") {
      stats.total += 1;
      const answered = hasAnswer(answers[q.id]);
      if (answered) stats.answered += 1;
      const qg = qgByQ.get(q.id);
      if (qg) {
        stats.autoMarked += 1;
        if (qg.outOf > 0 && qg.score === qg.outOf) stats.correct += 1;
      } else {
        stats.pending += 1;
      }
    }
    (byParent.get(q.id) ?? []).forEach(tally);
  }
  topQuestions.forEach(tally);

  const status = submission.status;
  const graded = status === "GRADED";
  const grade = submission.grade;

  return (
    <PageFrame
      type="record"
      width="reading"
      breadcrumb={[
        { label: "Tests", href: "/dashboard/tests" },
        { label: test.course.name, href: `/dashboard/courses/${test.courseId}` },
        { label: test.title },
      ]}
      status={
        <StatusChip tone={graded ? "success" : status === "SUBMITTED" ? "info" : "neutral"}>
          {graded ? "Marked" : status === "SUBMITTED" ? "Waiting to be marked" : status === "LATE" ? "Handed in late" : "In progress"}
        </StatusChip>
      }
    >
      <PageTitle
        eyebrow={`${test.course.name} · with ${tutorOf(test.course)?.fullName ?? "your tutor"}`}
        title={test.title}
      />

      {/* ───── Summary table ───── */}
      <Card className="p-0 overflow-hidden">
        <div className="border-b border-border px-5 py-3">
          <h2 className="font-display text-sm leading-tight text-foreground">
            Summary
          </h2>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-5 py-4 sm:grid-cols-4">
          <SummaryStat label="Student" value={student.fullName} />
          <SummaryStat
            label="Handed in"
            value={
              submission.submittedAt
                ? dateFmt.format(submission.submittedAt)
                : "—"
            }
          />
          <SummaryStat
            label="Time limit"
            value={test.timeLimit ? `${test.timeLimit} min` : "No time limit"}
          />
          <SummaryStat
            label="Questions"
            value={String(stats.total)}
          />
          <SummaryStat
            label="Answered"
            value={`${stats.answered}/${stats.total}`}
          />
          {canSeeGrades ? (
            <>
              <SummaryStat
                label="Marked automatically"
                value={`${stats.autoMarked}/${stats.total}`}
              />
              <SummaryStat
                label="Waiting for your tutor"
                value={String(stats.pending)}
                muted={stats.pending === 0}
              />
              <SummaryStat
                label={graded ? "Your mark" : "Mark so far"}
                value={
                  grade
                    ? `${grade.score}/${grade.outOf}`
                    : "—"
                }
                strong
              />
            </>
          ) : (
            <SummaryStat
              label="Your mark"
              value="Shows once your tutor has marked the test"
              muted
            />
          )}
        </dl>
      </Card>

      {/* ───── Overall score callout (only when there's a grade to show) ───── */}
      {canSeeGrades && grade && (
        <TonePanel tone="accent" className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex items-center gap-3">
            <div className="bg-brand-terracotta/15 text-brand-terracotta flex size-12 items-center justify-center rounded-md">
              <GraduationCap className="size-6" />
            </div>
            <div>
              <p className="font-display text-3xl tabular-nums text-foreground">
                {grade.score}
                <span className="text-muted-foreground"> / {grade.outOf}</span>
              </p>
              <p className="text-muted-foreground text-xs">
                {grade.outOf > 0
                  ? `${Math.round((grade.score / grade.outOf) * 100)}% ${graded ? "overall" : "so far"}`
                  : ""}
              </p>
            </div>
          </div>
          {submission.feedback && (
            <p className="text-muted-foreground max-w-md text-sm italic">
              &ldquo;{submission.feedback}&rdquo;
            </p>
          )}
        </TonePanel>
      )}

      {/* ───── A past paper's files, to read the answers against (contracts/past-papers.md) ───── */}
      {test.paperFileUrls.length > 0 && (
        <Card className="space-y-3 p-5">
          <div>
            <h2 className="font-display text-sm leading-tight text-foreground">The paper</h2>
            <p className="text-muted-foreground text-xs">Your answers below are numbered as on the paper.</p>
          </div>
          <ul className="space-y-1">
            {paperFiles(test.paperFileUrls).map((f) => (
              <li key={f.url}>
                <a href={f.url} target="_blank" rel="noreferrer" className="text-brand-terracotta inline-flex items-center gap-1 text-sm hover:underline">
                  <FileText className="size-3" />
                  {f.label}
                  <ExternalLink className="size-3" />
                </a>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* ───── Test memo (tutor's worked solutions) — only once graded ───── */}
      {graded && test.memoFileUrls.length > 0 && (
        <Card className="space-y-3 p-5">
          <div>
            <h2 className="font-display text-sm leading-tight text-foreground">Memo</h2>
            <p className="text-muted-foreground text-xs">
              Your tutor&apos;s worked solutions for this test.
            </p>
          </div>
          <ul className="space-y-1">
            {test.memoFileUrls.map((url, i) => (
              <li key={`${url}-${i}`}>
                <a href={url} target="_blank" rel="noreferrer" className="text-brand-terracotta inline-flex items-center gap-1 text-sm hover:underline">
                  <FileText className="size-3" />
                  {memoName(url)}
                  <ExternalLink className="size-3" />
                </a>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* ───── Per-question breakdown ───── */}
      <Card className="overflow-hidden p-0">
        <div className="flex items-baseline justify-between gap-3 px-5 py-4">
          <h2 className="font-display text-lg leading-tight tracking-tight text-foreground">
            Questions
          </h2>
          <span className="text-muted-foreground text-xs tabular-nums">
            {topQuestions.length}{" "}
            {topQuestions.length === 1 ? "question" : "questions"}
          </span>
        </div>
        <Separator />
        <ol className="divide-border divide-y">
          {topQuestions.map((q, i) => (
            <li key={q.id} className="px-4 py-5 sm:px-5">
              <ReviewNode
                q={q}
                path={labels.get(q.id) ?? String(i + 1)}
                labels={labels}
                answers={answers}
                qgByQ={qgByQ}
                byParent={byParent}
                canSeeGrades={canSeeGrades}
              />
            </li>
          ))}
        </ol>
      </Card>
    </PageFrame>
  );
}

/* ─── Helpers + subcomponents ──────────────────────────────────────────── */

function memoName(url: string): string {
  try {
    const last = decodeURIComponent(url.split("?")[0]).split("/").pop() ?? url;
    return last.replace(/-[A-Za-z0-9]{20,}(\.[^.]+)$/, "$1");
  } catch {
    return url;
  }
}

function hasAnswer(v: unknown): boolean {
  if (v == null) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "string") return v.trim() !== "";
  if (typeof v === "object") return Object.keys(v as object).length > 0;
  return true;
}

function SummaryStat({
  label,
  value,
  muted,
  strong,
}: {
  label: string;
  value: string;
  muted?: boolean;
  strong?: boolean;
}) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd
        className={cn(
          "mt-0.5 truncate text-sm tabular-nums",
          strong && "font-display text-base text-foreground",
          !strong && !muted && "text-foreground",
          muted && "text-muted-foreground",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

const SUB_LETTERS = "abcdefghijklmnopqrstuvwxyz";

function ReviewNode({
  q,
  path,
  answers,
  qgByQ,
  byParent,
  canSeeGrades,
  labels,
  depth = 0,
}: {
  q: QuestionRow;
  path: string;
  labels: Map<string, string>;
  answers: Record<string, unknown>;
  qgByQ: Map<string | null, { score: number; outOf: number; feedback: string | null; criteria: unknown }>;
  byParent: Map<string | null, QuestionRow[]>;
  canSeeGrades: boolean;
  depth?: number;
}) {
  const isContext = q.type === "NONE";
  const qg = qgByQ.get(q.id);
  const answered = hasAnswer(answers[q.id]);

  // Status → colour scheme. Applied to the left border of each card so the
  // student can scan the list vertically for correctness at a glance.
  //   green — correct
  //   sky   — partially correct (some marks, but not all)
  //   red   — incorrect
  //   amber — pending review (subjective, no grade yet)
  //   muted — context block
  //
  // Partial credit used to be coloured green, which told a student who
  // scored 4/6 that they had the question right. It gets its own tone:
  // green is reserved for full marks.
  const statusTone = questionStatusTone({ isContext, answered, grade: qg });

  const toneBorder = {
    correct: "border-l-emerald-500/70",
    partial: "border-l-sky-500/70",
    wrong: "border-l-red-500/70",
    pending: "border-l-amber-500/70",
    unanswered: "border-l-slate-300",
    context: "border-l-muted-foreground/30",
  }[statusTone];

  // Sky rather than another warm colour: amber already means "a human
  // hasn't looked at this yet", and a second orange next to it would read
  // as the same state at a glance.
  const tonePill = {
    correct: { label: "Correct", cls: "bg-emerald-100 text-emerald-800" },
    partial: { label: "Partially correct", cls: "bg-sky-100 text-sky-800" },
    wrong: { label: "Incorrect", cls: "bg-red-100 text-red-800" },
    pending: { label: "Waiting for your tutor", cls: "bg-amber-100 text-amber-800" },
    unanswered: { label: "Not answered", cls: "bg-slate-100 text-slate-600" },
    context: { label: "Information", cls: "bg-slate-100 text-slate-600" },
  }[statusTone];

  const children = byParent.get(q.id) ?? [];

  return (
    <div className={cn("space-y-3 border-l-4 pl-3 sm:pl-4", toneBorder)}>
      {/* On phones the status pill + score sit above the question rather
          than beside it, so the question text keeps the full width. */}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-muted-foreground text-xs font-medium tabular-nums">
            {isContext ? `Information ${path}` : `Question ${path} · ${q.points} ${q.points === 1 ? "mark" : "marks"}`}
          </p>
          <div className="mt-1">
            <LessonMarkdown content={q.question} className="prose-sm" />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3 empty:hidden">
          {canSeeGrades && !isContext && (
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
                tonePill.cls,
              )}
            >
              {statusTone === "correct" && <CheckCircle2 className="size-3" />}
              {statusTone === "partial" && <CircleDot className="size-3" />}
              {statusTone === "wrong" && <XCircle className="size-3" />}
              {statusTone === "pending" && <Hourglass className="size-3" />}
              {statusTone === "unanswered" && <AlertTriangle className="size-3" />}
              {tonePill.label}
            </span>
          )}
          {canSeeGrades && qg && (
            <span className="font-display tabular-nums text-foreground text-sm">
              {qg.score}
              <span className="text-muted-foreground"> / {qg.outOf}</span>
            </span>
          )}
        </div>
      </div>

      {!isContext && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <AnswerBlock
            title="Your answer"
            tone={
              !answered
                ? "muted"
                : statusTone === "correct"
                  ? "correct"
                  : statusTone === "partial"
                    ? "partial"
                    : statusTone === "wrong"
                      ? "wrong"
                      : "neutral"
            }
            body={<AnswerView type={q.type} value={answers[q.id]} />}
          />
          {canSeeGrades &&
            (statusTone === "wrong" ||
              statusTone === "partial" ||
              statusTone === "pending") &&
            hasKey(q) && (
              <AnswerBlock
                // A manually-marked question has a model answer, not a
                // "correct" one - calling it correct implies the student's
                // differing answer was wrong, which is the tutor's call.
                title={isManuallyMarked(q.type) ? "Model answer" : "Correct answer"}
                tone="correct-outline"
                body={<CorrectAnswerView q={q} />}
              />
            )}
        </div>
      )}

      {canSeeGrades && qg ? <CriterionList items={criterionBreakdown(readRubric(q.rubric), qg.criteria)} /> : null}

      {canSeeGrades && qg?.feedback && (
        <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm">
          <p className="mb-1 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-amber-800">
            <Wand2 className="size-3" />
            Your tutor&apos;s comment
          </p>
          <LessonMarkdown content={qg.feedback} className="prose-sm" />
        </div>
      )}

      {!isContext && !answered && (
        <p className="text-muted-foreground inline-flex items-center gap-1 text-xs italic">
          <Clock className="size-3" />
          You didn&apos;t answer this question.
        </p>
      )}

      {children.length > 0 && (
        <div className="mt-3 space-y-4">
          {children.map((c, i) => {
            const seg =
              depth === 0
                ? SUB_LETTERS[i % SUB_LETTERS.length] ?? String(i + 1)
                : String(i + 1);
            return (
              <ReviewNode
                key={c.id}
                q={c}
                path={labels.get(c.id) ?? `${path}.${seg}`}
                labels={labels}
                answers={answers}
                qgByQ={qgByQ}
                byParent={byParent}
                canSeeGrades={canSeeGrades}
                depth={depth + 1}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function AnswerBlock({
  title,
  tone,
  body,
}: {
  title: string;
  tone: "correct" | "partial" | "wrong" | "muted" | "neutral" | "correct-outline";
  body: React.ReactNode;
}) {
  const cls = {
    correct: "border-emerald-200 bg-emerald-50",
    partial: "border-sky-200 bg-sky-50",
    wrong: "border-red-200 bg-red-50",
    muted: "border-slate-200 bg-slate-50/60",
    neutral: "border-border bg-muted/40",
    "correct-outline": "border-emerald-300 bg-white",
  }[tone];
  return (
    <div className={cn("rounded-md border p-3 text-sm", cls)}>
      <p className="text-muted-foreground mb-1 text-xs font-medium uppercase tracking-wide">
        {title}
      </p>
      {body}
    </div>
  );
}

function AnswerView({ type, value }: { type: string; value: unknown }) {
  const empty =
    value == null ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0);
  if (empty) {
    return <p className="text-muted-foreground italic text-xs">You didn&apos;t answer this question.</p>;
  }
  switch (type) {
    case "MULTIPLE_CHOICE":
    case "TRUE_FALSE":
    case "NUMERIC":
      return <div className="text-foreground"><LessonMarkdown content={String(value)} className="prose-sm" /></div>;
    // Typed answers: shown as written, with any $…$ maths typeset (B design 01, phase 1).
    case "SHORT_ANSWER":
    case "ESSAY":
      return <AnswerText text={String(value)} className="text-foreground" />;
    case "MATH_EXPRESSION":
      return <MathsAnswerText tex={String(value)} className="text-foreground" />;
    case "CODE":
      return <div className="font-mono text-xs whitespace-pre-wrap text-foreground">{String(value)}</div>;
    case "MULTI_SELECT": {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      return (
        <ul className="text-foreground list-disc pl-5 space-y-0.5">
          {arr.map((v, i) => <li key={i}><LessonMarkdown content={v} className="prose-sm" /></li>)}
        </ul>
      );
    }
    case "FILL_IN_THE_BLANK": {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      return (
        <ol className="text-foreground list-decimal pl-5 space-y-0.5">
          {arr.map((v, i) => (
            <li key={i}>{v || <span className="text-muted-foreground italic">blank</span>}</li>
          ))}
        </ol>
      );
    }
    case "REORDER": {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      return (
        <ol className="text-foreground list-decimal pl-5 space-y-0.5">
          {arr.map((v, i) => <li key={i}><LessonMarkdown content={v} className="prose-sm" /></li>)}
        </ol>
      );
    }
    case "MATCHING": {
      const arr = Array.isArray(value) ? (value as Array<{ left: string; right: string }>) : [];
      return (
        <ul className="text-foreground space-y-1">
          {arr.map((p, i) => (
            <li key={i} className="flex items-center gap-2">
              <span className="min-w-0"><LessonMarkdown content={p.left} className="prose-sm" /></span>
              <span className="text-muted-foreground text-xs">→</span>
              <span className="min-w-0"><LessonMarkdown content={p.right} className="prose-sm" /></span>
            </li>
          ))}
        </ul>
      );
    }
    case "FILE_UPLOAD": {
      const uploads = toFileAnswers(value);
      if (uploads.length === 0) {
        return <p className="text-muted-foreground italic text-xs">No file uploaded.</p>;
      }
      return (
        <ul className="space-y-1">
          {uploads.map((f, i) => (
            <li key={`${f.fileUrl}-${i}`}>
              <a href={f.fileUrl} target="_blank" rel="noreferrer" className="text-brand-terracotta inline-flex items-center gap-1 text-sm hover:underline">
                <FileText className="size-3" />
                {f.fileName}
                <ExternalLink className="size-3" />
              </a>
            </li>
          ))}
        </ul>
      );
    }
    default:
      return (
        <pre className="text-foreground text-xs whitespace-pre-wrap">
          {JSON.stringify(value, null, 2)}
        </pre>
      );
  }
}

/**
 * Does this question have anything to reveal? A subjective question with
 * no model answer recorded has nothing worth a panel, and a NONE block is
 * not a question at all.
 */
function hasKey(q: QuestionRow): boolean {
  switch (q.type) {
    case "NONE":
      return false;
    case "ESSAY":
    case "CODE":
      return typeof q.answer === "string" && q.answer.trim() !== "";
    case "FILE_UPLOAD":
      return toFileUploadMemo(q.answer) !== null;
    case "MATCHING":
      return Array.isArray(q.matchPairs) && q.matchPairs.length > 0;
    case "REORDER":
      return (q.reorderItems ?? []).length > 0;
    case "MULTI_SELECT":
    case "FILL_IN_THE_BLANK":
      return Array.isArray(q.answer) && q.answer.length > 0;
    default:
      return q.answer != null && String(q.answer).trim() !== "";
  }
}

function CorrectAnswerView({ q }: { q: QuestionRow }) {
  switch (q.type) {
    case "MATH_EXPRESSION":
      if (typeof q.answer !== "string" || q.answer.trim() === "") {
        return <p className="text-muted-foreground italic text-xs">Your tutor marks this one.</p>;
      }
      return <MathsAnswerText tex={q.answer} className="text-foreground" />;
    case "MULTIPLE_CHOICE":
    case "TRUE_FALSE":
    case "SHORT_ANSWER":
    case "NUMERIC":
      if (q.answer == null || (typeof q.answer === "string" && q.answer.trim() === "")) {
        return <p className="text-muted-foreground italic text-xs">Your tutor marks this one.</p>;
      }
      return <div className="text-foreground"><LessonMarkdown content={String(q.answer)} className="prose-sm" /></div>;

    case "MULTI_SELECT": {
      const arr = Array.isArray(q.answer) ? (q.answer as string[]) : [];
      if (arr.length === 0) return <p className="text-muted-foreground italic text-xs">Your tutor hasn&apos;t added the answer.</p>;
      return (
        <ul className="text-foreground list-disc pl-5 space-y-0.5">
          {arr.map((v, i) => <li key={i}><LessonMarkdown content={v} className="prose-sm" /></li>)}
        </ul>
      );
    }

    case "FILL_IN_THE_BLANK": {
      const arr = Array.isArray(q.answer) ? (q.answer as string[]) : [];
      if (arr.length === 0) return <p className="text-muted-foreground italic text-xs">Your tutor hasn&apos;t added the answer.</p>;
      return (
        <ol className="text-foreground list-decimal pl-5 space-y-0.5">
          {arr.map((v, i) => <li key={i}>{v}</li>)}
        </ol>
      );
    }

    case "REORDER": {
      const arr = q.reorderItems ?? [];
      if (arr.length === 0) return <p className="text-muted-foreground italic text-xs">Your tutor hasn&apos;t added the answer.</p>;
      return (
        <ol className="text-foreground list-decimal pl-5 space-y-0.5">
          {arr.map((v, i) => <li key={i}><LessonMarkdown content={v} className="prose-sm" /></li>)}
        </ol>
      );
    }

    case "MATCHING": {
      const pairs = (q.matchPairs ?? []) as Array<{ left: string; right: string }>;
      if (pairs.length === 0) return <p className="text-muted-foreground italic text-xs">Your tutor hasn&apos;t added the answer.</p>;
      return (
        <ul className="text-foreground space-y-1">
          {pairs.map((p, i) => (
            <li key={i} className="flex items-center gap-2">
              <span className="min-w-0"><LessonMarkdown content={p.left} className="prose-sm" /></span>
              <span className="text-muted-foreground text-xs">→</span>
              <span className="min-w-0"><LessonMarkdown content={p.right} className="prose-sm" /></span>
            </li>
          ))}
        </ul>
      );
    }

    // Subjective types have no machine-checkable key, but the tutor may
    // have recorded a model answer. Showing it lets the student compare
    // their work against what a full-mark response looks like; the mark
    // itself still comes from a human.
    case "ESSAY":
    case "CODE": {
      if (typeof q.answer !== "string" || q.answer.trim() === "") {
        return <p className="text-muted-foreground italic text-xs">Your tutor marks this one, and hasn&apos;t added a model answer.</p>;
      }
      return q.type === "CODE" ? (
        <pre className="text-foreground whitespace-pre-wrap font-mono text-xs">{q.answer}</pre>
      ) : (
        <div className="text-foreground"><LessonMarkdown content={q.answer} className="prose-sm" /></div>
      );
    }

    case "FILE_UPLOAD": {
      const solution = toFileUploadMemo(q.answer);
      if (!solution) {
        return <p className="text-muted-foreground italic text-xs">Your tutor marks this one, and hasn&apos;t added a model answer.</p>;
      }
      if (solution.kind === "text") {
        return <div className="text-foreground"><LessonMarkdown content={solution.text} className="prose-sm" /></div>;
      }
      return (
        <ul className="space-y-1">
          {solution.files.map((f, i) => (
            <li key={`${f.fileUrl}-${i}`}>
              <a href={f.fileUrl} target="_blank" rel="noreferrer" className="text-brand-terracotta inline-flex items-center gap-1 text-sm hover:underline">
                <FileText className="size-3" />
                {f.fileName}
                <ExternalLink className="size-3" />
              </a>
            </li>
          ))}
        </ul>
      );
    }

    case "NONE":
      return null;

    default:
      return null;
  }
}

/** The tutor's marks per rubric criterion (#216), when they were saved. */
function CriterionList({ items }: { items: ReturnType<typeof criterionBreakdown> }) {
  if (!items) return null;
  return (
    <div className="border-border rounded-md border p-3 text-sm">
      <p className="text-muted-foreground mb-1.5 text-xs font-medium">Marks by criterion</p>
      <dl className="space-y-1">
        {items.map((c) => (
          <div key={c.id} className="flex items-baseline justify-between gap-3">
            <dt className="text-foreground min-w-0">{c.label}</dt>
            <dd className="text-muted-foreground shrink-0 tabular-nums">
              {c.awarded} / {c.max}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
