/**
 * /dashboard/children/[userId]/topics/[courseId]: a parent's view of their
 * child's topic map for one course (the learner's
 * /dashboard/courses/[id]/topics, read-only). Same gate as the child page:
 * an active guardianship with grades.view, and the child on the course.
 * Released marks only, as for the learner. Tiles don't link anywhere,
 * since lessons are the child's to open.
 */

import { notFound, redirect } from "next/navigation";

import { PageFrame, PageTitle } from "@/components/shell/page-frame";
import { ProgressBar } from "@/components/ui/progress-bar";
import { childRoutes } from "@/features/activity/lib/child-overview";
import { TopicMap } from "@/features/courses/components/topic-map";
import { curriculumLabel } from "@/features/courses/lib/curriculum";
import { TOPIC_PASS, topicCounts } from "@/features/courses/lib/topic-map";
import { getCourseDetailById } from "@/features/courses/queries";
import { learnerTopicMap } from "@/features/courses/topic-map";
import { prisma } from "@/lib/db";
import { canIn, getViewer } from "@/lib/viewer";

export const metadata = { title: "Topics" };

export default async function ChildTopicsPage({ params }: { params: Promise<{ userId: string; courseId: string }> }) {
  const viewer = await getViewer();
  if (!viewer) redirect("/");
  const { userId, courseId } = await params;
  const child = viewer.children.find((c) => c.userId === userId);
  if (!child || !(await canIn(viewer, "grades.view", { childUserId: userId }))) notFound();

  const [student, course] = await Promise.all([
    prisma.student.findUnique({ where: { userId }, select: { id: true } }),
    getCourseDetailById(courseId),
  ]);
  // A course the child isn't on looks the same as a missing one.
  if (!student || !course || !course.students.some((s) => s.id === student.id)) notFound();

  const first = child.name.split(" ")[0] || child.name;
  const { nodes } = await learnerTopicMap(student.id, courseId);
  const c = topicCounts(nodes);
  return (
    <PageFrame
      type="record"
      breadcrumb={[{ label: "Your children", href: childRoutes.home }, { label: child.name, href: childRoutes.child(userId) }, { label: course.name }]}
    >
      <PageTitle
        title={`${course.name}: topics`}
        description={
          nodes.length === 0
            ? "The tutor hasn't chosen this course's curriculum yet, so there are no topics to show."
            : `${curriculumLabel(course)}. A topic is passed at ${TOPIC_PASS}% or more on its marked questions. Only marks the tutor has released count.`
        }
        properties={
          nodes.length ? (
            <div className="flex max-w-md items-center gap-3">
              <ProgressBar label={`Topics ${first} has passed`} value={c.passed} max={c.total} valueText={`${c.passed} of ${c.total} passed`} tone="success" />
              <span className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
                {c.passed} of {c.total} passed
              </span>
            </div>
          ) : undefined
        }
      />
      {nodes.length ? <TopicMap nodes={nodes} labels={{ none: "Not started", started: "Started", passed: "Passed" }} /> : null}
    </PageFrame>
  );
}
