/**
 * /dashboard/leaderboards (contracts/leaderboards.md). Staff: the boards
 * they run and "New leaderboard". Students: the boards on their courses.
 * Hidden until the leaderboards service is live in the catalogue.
 */

import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { PageFrame, PageTitle } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { WriteGuard } from "@/components/shell/workspace-access";
import { EmptyState, Scene } from "@/components/ui/empty-state";
import { NewLeaderboardDialog } from "@/features/assessments/components/leaderboards";
import { boardChoices, boardCourseIds, boardOn, leaderboardsLive, listBoardsForStaff, listBoardsForStudent, type Board } from "@/features/assessments/leaderboard-queries";
import { PERIOD_LABELS, SCORE_LABELS } from "@/features/assessments/lib/leaderboards";
import { getCourseScope } from "@/features/courses/course-access";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getViewer } from "@/lib/viewer";

export const metadata = { title: "Leaderboards" };

export default async function LeaderboardsPage() {
  if (!leaderboardsLive()) notFound();
  const session = await auth();
  if (!session?.user) redirect("/");
  const viewer = await getViewer();
  const workspace = viewer?.workspace;

  if (session.user.role === "STUDENT") {
    const student = await prisma.student.findUnique({ where: { email: session.user.email }, select: { id: true } });
    const boards = student ? await listBoardsForStudent(student.id) : [];
    return (
      <PageFrame type="list" breadcrumb={[{ label: "Leaderboards" }]}>
        <PageTitle title="Leaderboards" description="Boards your tutors run. Practice and effort boards never show marks." />
        {boards.length ? (
          <BoardList boards={boards} />
        ) : (
          <EmptyState illustration={<Scene name="nothing-to-grade" />} title="No leaderboards yet" description="When a tutor starts one on your course, it shows here." />
        )}
      </PageFrame>
    );
  }
  if (session.user.role !== "TUTOR" || !workspace) redirect("/dashboard");

  const scope = await getCourseScope(session.user.id);
  const [boards, choices] = await Promise.all([listBoardsForStaff(scope, workspace.id), boardChoices(scope, workspace.id)]);
  // Only courses with the service can go on a board.
  const on: typeof choices = [];
  for (const c of choices) if (await boardOn([c.id])) on.push(c);

  return (
    <PageFrame
      type="list"
      breadcrumb={[{ label: "Leaderboards" }]}
      actions={
        on.length ? (
          <WriteGuard label="New leaderboard" variant="brand">
            <NewLeaderboardDialog courses={on.map((c) => ({ id: c.id, name: c.name, tests: c.tests.map((t) => ({ id: t.id, title: t.title })) }))} />
          </WriteGuard>
        ) : null
      }
    >
      <PageTitle
        title="Leaderboards"
        description="Run a competition, a weekly or monthly effort board, or a board for any task you score. Students see the top ten and their own place."
      />
      {boards.length ? (
        <BoardList boards={boards} staff />
      ) : (
        <EmptyState
          illustration={<Scene name="nothing-to-grade" />}
          title="No leaderboards yet"
          description={on.length ? "Choose New leaderboard to start one." : "Leaderboards need Pro on the course. Turn it on under the course's Services."}
        />
      )}
    </PageFrame>
  );
}

function BoardList({ boards, staff = false }: { boards: Board[]; staff?: boolean }) {
  return (
    <ul className="divide-border border-border divide-y rounded-md border">
      {boards.map((b) => {
        const courses = b.test ? b.test.title : b.courses.map((c) => c.course.name).join(", ");
        return (
          <li key={b.id}>
            <Link href={`/dashboard/leaderboards/${b.id}`} className="hover:bg-muted/40 flex items-center justify-between gap-3 px-4 py-3 transition-colors">
              <div className="min-w-0">
                <p className="text-foreground font-medium [overflow-wrap:anywhere]">{b.title}</p>
                <p className="text-muted-foreground truncate text-xs">
                  {SCORE_LABELS[b.score].title}
                  {b.score === "TEST" ? "" : ` · ${PERIOD_LABELS[b.period]}`} · {courses}
                </p>
              </div>
              {staff && b.archivedAt ? <StatusChip tone="neutral">Archived</StatusChip> : null}
              {staff && !b.archivedAt && boardCourseIds(b).length > 1 ? (
                <span className="text-muted-foreground shrink-0 text-xs">{boardCourseIds(b).length} courses</span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
