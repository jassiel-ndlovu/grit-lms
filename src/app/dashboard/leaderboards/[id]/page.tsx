/**
 * /dashboard/leaderboards/[id] (contracts/leaderboards.md). Staff see
 * everyone, settings and, on a points board, giving points. Students see
 * the top ten and their own place. The page refreshes itself: every 15
 * seconds while a competition's test is open, every minute otherwise.
 */

import { notFound, redirect } from "next/navigation";

import { PageFrame, PageSection, PageTitle } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { AutoRefresh, BoardSettings, GivePoints, RemovePointsButton } from "@/features/assessments/components/leaderboards";
import { getBoardForStaff, getBoardForStudent, leaderboardsLive, readBoard, recentPoints, type Board, type BoardRead } from "@/features/assessments/leaderboard-queries";
import { PERIOD_LABELS, SCORE_LABELS, periodText, refreshMs, rowText, shortName, studentSlice, type RankedRow } from "@/features/assessments/lib/leaderboards";
import { getCourseScope } from "@/features/courses/course-access";
import { auth } from "@/lib/auth";
import { DEFAULT_TIME_ZONE, schoolDateFormat } from "@/lib/datetime";
import { prisma } from "@/lib/db";
import { cn } from "@/lib/utils";
import { getViewer } from "@/lib/viewer";

export const metadata = { title: "Leaderboard" };

const dayFmt = schoolDateFormat({ day: "numeric", month: "short", year: "numeric" });
const LIST = "/dashboard/leaderboards";

export default async function LeaderboardPage({ params }: { params: Promise<{ id: string }> }) {
  if (!leaderboardsLive()) notFound();
  const { id } = await params;
  const session = await auth();
  if (!session?.user) redirect("/");
  const viewer = await getViewer();
  const timeZone = viewer?.workspace?.timezone || DEFAULT_TIME_ZONE;
  const now = new Date();

  if (session.user.role === "STUDENT") {
    const student = await prisma.student.findUnique({ where: { email: session.user.email }, select: { id: true } });
    const board = student ? await getBoardForStudent(id, student.id) : null;
    if (!student || !board) notFound();
    const read = await readBoard(board, now, timeZone, { forStudent: true });
    const slice = studentSlice(read.ranking, student.id);
    const name = (r: RankedRow) => (r.studentId === student.id ? "You" : board.fullNames ? r.fullName : shortName(r.fullName));
    const total = read.ranking.ranked.length + read.ranking.waiting.length;
    const mine = read.ranking.ranked.find((r) => r.studentId === student.id);
    return (
      <PageFrame type="record" breadcrumb={[{ label: "Leaderboards", href: LIST }, { label: board.title }]}>
        <AutoRefresh ms={refreshMs(board.score, read.live)} />
        <BoardTitle board={board} read={read} />
        <p className="text-foreground text-sm" aria-live="polite">
          {mine
            ? `You're ${ordinal(mine.rank)} of ${total}: ${rowText(board.score, mine, read.outOf)}.`
            : board.score === "TEST"
              ? "Your place shows once your marks are out."
              : "You haven't started yet. Your place shows once you do."}
        </p>
        <PageSection title={board.score === "TEST" ? "Top places" : "Top ten"}>
          <RankTable rows={slice.rows} me={slice.me} name={name} board={board} read={read} highlight={student.id} />
        </PageSection>
        <PreviousTop board={board} read={read} name={(r) => (board.fullNames ? r.fullName : shortName(r.fullName))} />
      </PageFrame>
    );
  }
  if (session.user.role !== "TUTOR") redirect("/dashboard");

  const scope = await getCourseScope(session.user.id);
  const board = await getBoardForStaff(id, scope);
  if (!board) notFound();
  const read = await readBoard(board, now, timeZone, { forStudent: false });
  const points = board.score === "POINTS" ? await recentPoints(board.id) : [];
  const everyone = [...read.ranking.ranked, ...read.ranking.waiting].sort((a, b) => a.fullName.localeCompare(b.fullName));

  return (
    <PageFrame type="record" breadcrumb={[{ label: "Leaderboards", href: LIST }, { label: board.title }]}>
      {board.archivedAt ? null : <AutoRefresh ms={refreshMs(board.score, read.live)} />}
      <BoardTitle board={board} read={read} staff />
      <PageSection title="Everyone" description={board.score === "TEST" ? "You see every mark. Students see only marks released to them." : undefined}>
        <RankTable rows={read.ranking.ranked} me={null} name={(r) => r.fullName} board={board} read={read} />
        {read.ranking.waiting.length ? (
          <p className="text-muted-foreground mt-3 text-sm">
            {board.score === "TEST" ? "Not handed in yet" : "Not started yet"}: {read.ranking.waiting.map((r) => r.fullName).join(", ")}.
          </p>
        ) : null}
      </PageSection>
      <PreviousTop board={board} read={read} name={(r) => r.fullName} />
      {board.score === "POINTS" ? (
        <PageSection title="Give points" description="Each award is listed below, so you can take back a mistake.">
          {board.archivedAt ? (
            <p className="text-muted-foreground text-sm">Bring the board back to give points.</p>
          ) : (
            <GivePoints boardId={board.id} students={everyone.map((r) => ({ id: r.studentId, fullName: r.fullName }))} />
          )}
          {points.length ? (
            <ul className="divide-border mt-4 divide-y text-sm">
              {points.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="text-foreground font-medium">{p.fullName}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · {p.points > 0 ? "+" : ""}
                      {p.points} · {p.reason} · {dayFmt.format(p.createdAt)}
                    </span>
                  </span>
                  <RemovePointsButton boardId={board.id} pointsId={p.id} label={`${p.points} points for ${p.fullName}`} />
                </li>
              ))}
            </ul>
          ) : null}
        </PageSection>
      ) : null}
      <PageSection title="Settings">
        <BoardSettings board={{ id: board.id, title: board.title, fullNames: board.fullNames, archived: Boolean(board.archivedAt) }} />
      </PageSection>
    </PageFrame>
  );
}

function BoardTitle({ board, read, staff = false }: { board: Board; read: BoardRead; staff?: boolean }) {
  const where = board.test ? board.test.title : board.courses.map((c) => c.course.name).join(", ");
  return (
    <PageTitle
      title={board.title}
      description={`${SCORE_LABELS[board.score].about} ${where}.`}
      properties={
        <span className="flex flex-wrap items-center gap-2">
          <StatusChip tone={read.live ? "success" : "neutral"}>{read.live ? "Live" : board.score === "TEST" ? "Test closed" : periodText(board.period, read.range, (d) => dayFmt.format(d))}</StatusChip>
          {staff && board.archivedAt ? <StatusChip tone="warning">Archived</StatusChip> : null}
          {staff && board.score !== "TEST" ? <span className="text-muted-foreground text-xs">{PERIOD_LABELS[board.period]}</span> : null}
        </span>
      }
    />
  );
}

function RankTable({
  rows, me, name, board, read, highlight,
}: {
  rows: RankedRow[];
  me: RankedRow | null;
  name: (r: RankedRow) => string;
  board: Board;
  read: BoardRead;
  highlight?: string;
}) {
  if (!rows.length) {
    return <p className="text-muted-foreground text-sm">{board.score === "TEST" ? "No marks on the board yet." : "No one has started yet."}</p>;
  }
  const line = (r: RankedRow, gap = false) => (
    <tr key={r.studentId} className={cn(r.studentId === highlight && "bg-accent/40 font-medium", gap && "border-t-2 border-dashed")}>
      <th scope="row" className="text-muted-foreground w-14 px-3 py-2 text-left font-normal tabular-nums">
        {ordinal(r.rank)}
      </th>
      <td className="text-foreground px-3 py-2 [overflow-wrap:anywhere]">{name(r)}</td>
      <td className="text-muted-foreground px-3 py-2 text-right tabular-nums">{rowText(board.score, r, read.outOf)}</td>
    </tr>
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[22rem] text-sm">
        <thead className="sr-only">
          <tr>
            <th scope="col">Place</th>
            <th scope="col">Name</th>
            <th scope="col">Score</th>
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {rows.map((r) => line(r))}
          {me ? line(me, true) : null}
        </tbody>
      </table>
    </div>
  );
}

function PreviousTop({ board, read, name }: { board: Board; read: BoardRead; name: (r: RankedRow) => string }) {
  if (!read.previous?.ranked.length) return null;
  return (
    <PageSection title={board.period === "WEEK" ? "Last week's top three" : "Last month's top three"}>
      <ol className="space-y-1 text-sm">
        {read.previous.ranked.map((r) => (
          <li key={r.studentId} className="flex justify-between gap-3">
            <span>
              <span className="text-muted-foreground tabular-nums">{ordinal(r.rank)}</span> <span className="text-foreground">{name(r)}</span>
            </span>
            <span className="text-muted-foreground tabular-nums">{rowText(board.score, r, read.outOf)}</span>
          </li>
        ))}
      </ol>
    </PageSection>
  );
}

/** 1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st. */
function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}
