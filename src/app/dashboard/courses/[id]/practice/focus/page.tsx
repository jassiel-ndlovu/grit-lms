/**
 * /dashboard/courses/[id]/practice/focus — adaptive practice
 * (contracts/practice.md, Draft 2): a session on the student's weakest
 * topics, drawn from every published set on the course. Answers schedule
 * each question as they do in its own set.
 */

import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { PageTitle } from "@/components/shell/page-frame";
import { Button } from "@/components/ui/button";
import { EmptyState, Scene } from "@/components/ui/empty-state";
import { PracticeRunner } from "@/features/assessments/components/practice-runner";
import { buildFocusQueue } from "@/features/assessments/lib/adaptive-practice";
import { practiceNodes } from "@/features/assessments/lib/practice";
import { readBankNode } from "@/features/assessments/lib/question-bank";
import { hasPractice, practiceFocusForStudent } from "@/features/assessments/practice-queries";
import { StudentCourseFrame, studentCourseRoutes } from "@/features/courses/components/student-course-frame";
import { topicByCode } from "@/features/courses/lib/curriculum";
import { enrolledStudent } from "@/features/courses/lib/tenancy-where";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const metadata = { title: "Practise your weak spots" };

export default async function PracticeFocusPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: courseId } = await params;
  const session = await auth();
  if (!session?.user) redirect("/");
  if (session.user.role !== "STUDENT") redirect("/dashboard");

  const student = await prisma.student.findUnique({ where: { email: session.user.email }, select: { id: true } });
  if (!student) notFound();
  const course = await prisma.course.findFirst({ where: { id: courseId, ...enrolledStudent(student.id) }, select: { id: true, name: true } });
  if (!course || !(await hasPractice(course.id))) notFound();

  const { items, reviews, weak } = await practiceFocusForStudent(course.id, student.id);
  const queue = buildFocusQueue(items, reviews, weak, new Date()).flatMap((i) => {
    const node = readBankNode(i.data);
    return node ? [{ id: i.id, nodes: practiceNodes(node) }] : [];
  });
  const names = weak.map((w) => topicByCode(w.topic)?.title ?? w.topic);
  const back = studentCourseRoutes.practice(course.id);

  return (
    <StudentCourseFrame course={course} page="Your weak spots" parent={{ label: "Practice", href: back }} current={back}>
      <PageTitle
        title="Practise your weak spots"
        description={names.length ? `Questions on ${listText(names)}, from all your practice sets.` : undefined}
      />
      {queue.length ? (
        <PracticeRunner setId={`focus-${course.id}`} items={queue} backHref={back} />
      ) : (
        <EmptyState
          compact
          illustration={<Scene name="nothing-to-grade" />}
          title={names.length ? "Nothing more on these topics today" : "No weak spots right now"}
          description={
            names.length
              ? "You know the practice questions on these topics for now. They come back when they're due."
              : "Keep practising and doing your tests. When a topic needs more work, it shows here."
          }
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={back}>Back to practice</Link>
            </Button>
          }
        />
      )}
    </StudentCourseFrame>
  );
}

/** "a", "a and b", "a, b and c". */
function listText(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
