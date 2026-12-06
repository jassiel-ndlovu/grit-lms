/**
 * /dashboard/children/[userId] — a parent's view of one linked child.
 *
 * Server Component. Only a guardian with an ACTIVE guardianship over this
 * child gets in (`viewer.children` plus `canIn(..., { childUserId })`);
 * anyone else gets a 404, so the page never confirms a child exists.
 *
 * Shows the child's courses per workspace with lesson progress, released
 * marks only, and tests and assignments due in the next two weeks.
 * Read-only: the rows don't link into the student pages, which act as the
 * signed-in student.
 */

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BookOpen, CalendarCheck, CalendarDays, GraduationCap, Hourglass, MessagesSquare, Pencil, Receipt, Sparkles, Target, TrendingUp } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { PageFrame, PageTitle } from "@/components/shell/page-frame";
import { StatTile, StatTiles } from "@/components/ui/stat-tile";
import { Card } from "@/components/ui/card";
import { EmptyState, Scene } from "@/components/ui/empty-state";
import { practiceForChild } from "@/features/assessments/practice-queries";
import { placesForChild } from "@/features/assessments/leaderboard-queries";
import { WeakSpotList } from "@/features/assessments/components/weak-spots";
import { notesFromTutors } from "@/features/activity/at-risk";
import { getChildOverview } from "@/features/activity/child-overview";
import { FamilyNotes } from "@/features/activity/components/at-risk/views";
import { getAttendanceHistory } from "@/features/calendar/actions";
import { AttendanceHistory, type HistoryRow } from "@/features/events/components/attendance-history";
import { studyRoutes } from "@/features/courses/lib/study-ui";
import { childHasAssistant, childStudyChats } from "@/features/courses/study";
import { bookingRoutes } from "@/features/events/lib/booking-ui";
import { calendarRoutes } from "@/features/events/lib/calendar-ui";
import { FamilyReports } from "@/features/grades/components/term-reports/views";
import { releasedReportsFor } from "@/features/grades/term-reports";
import { childRoutes, UPCOMING_DAYS, upcomingStatusLabel, isHandedIn } from "@/features/activity/lib/child-overview";
import { getUserPreferences } from "@/features/users/preferences";
import { DEFAULT_TIME_ZONE, formatDate, resolveLocale } from "@/lib/datetime";
import { canIn, getViewer } from "@/lib/viewer";
import { ProgressBar } from "@/components/ui/progress-bar";

export const metadata = { title: "Your child" };

export default async function ChildPage({ params }: { params: Promise<{ userId: string }> }) {
  const viewer = await getViewer();
  if (!viewer) redirect("/");
  const { userId } = await params;
  const child = viewer.children.find((c) => c.userId === userId);
  if (!child || !(await canIn(viewer, "grades.view", { childUserId: userId }))) notFound();

  const prefs = await getUserPreferences(viewer.user.id);
  const dateCtx = { timeZone: prefs.timeZone ?? DEFAULT_TIME_ZONE, locale: resolveLocale(prefs.preferredLanguage) };
  const shortDate = (d: Date) => formatDate(d, dateCtx, { weekday: "short", month: "short", day: "numeric" });

  const now = new Date();
  const [overview, attendance, practice, reports, notes, assistant, chats, places] = await Promise.all([
    getChildOverview(child, now),
    getAttendanceHistory({ childUserId: userId }),
    practiceForChild(userId, now),
    releasedReportsFor(viewer, userId),
    notesFromTutors(viewer, userId),
    childHasAssistant(viewer, userId),
    childStudyChats(viewer, userId),
    placesForChild(userId, now),
  ]);
  const courseCount = overview.workspaces.reduce((s, w) => s + w.courses.length, 0);
  const latest = overview.marks[0] ?? null;

  return (
    <PageFrame type="record" breadcrumb={[{ label: "Your children", href: childRoutes.home }, { label: child.name }]}>
      <PageTitle
        eyebrow={child.workspaces.length ? child.workspaces.map((w) => w.name).join(" · ") : "Not on a course yet"}
        title={child.name}
        description={
          courseCount === 0
            ? "No courses yet."
            : `${courseCount} ${courseCount === 1 ? "course" : "courses"}. ${overview.progress.done} of ${overview.progress.total} lessons completed.`
        }
        properties={
          <StatTiles>
            <StatTile icon={<TrendingUp />} label="Progress" value={`${overview.progress.percent}%`} />
            <StatTile icon={<Target />} label="Due soon" value={String(overview.upcoming.length)} />
            <StatTile icon={<GraduationCap />} label="Latest mark" value={latest ? `${latest.percent}%` : "-"} />
          </StatTiles>
        }
      />

      <FamilyNotes notes={notes} ctx={dateCtx} />

      <section className="space-y-4">
        <h2 className="text-foreground text-base font-semibold">Courses</h2>
        {courseCount === 0 ? (
          <Card className="p-0">
            <EmptyState
              compact
              illustration={<Scene name="empty-courses" />}
              title="No courses yet"
              description={`Courses ${child.name.split(" ")[0]} is enrolled in show here.`}
            />
          </Card>
        ) : (
          overview.workspaces
            .filter((w) => w.courses.length > 0)
            .map((w) => (
              <div key={w.id ?? "other"} className="space-y-3">
                <h3 className="text-muted-foreground text-sm font-medium">{w.name}</h3>
                <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {w.courses.map((c) => (
                    <li key={c.id}>
                      <Card className="flex h-full flex-col gap-3 p-5">
                        <div className="space-y-1">
                          <p className="text-muted-foreground text-xs">{c.tutorName ?? "Course"}</p>
                          <p className="font-display line-clamp-2 text-lg leading-tight tracking-tight text-foreground">{c.name}</p>
                        </div>
                        <div className="mt-auto space-y-1.5">
                          <div className="flex items-baseline justify-between text-xs">
                            <span className="text-muted-foreground inline-flex items-center gap-1">
                              <BookOpen className="size-3" />
                              Lessons
                            </span>
                            <span className="font-medium tabular-nums">
                              {c.progress.done}/{c.progress.total}
                            </span>
                          </div>
                          <ProgressBar label="Lessons completed" value={c.progress.percent} valueText={`${c.progress.done} of ${c.progress.total}`} />
                          <Link className="text-xs font-medium hover:underline" href={childRoutes.topics(userId, c.id)}>
                            Topics
                          </Link>
                        </div>
                      </Card>
                    </li>
                  ))}
                </ul>
              </div>
            ))
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="space-y-4">
          <h2 className="text-foreground text-base font-semibold">
            Due in the next {UPCOMING_DAYS / 7} weeks
          </h2>
          <Card className="overflow-hidden p-0">
            {overview.upcoming.length === 0 ? (
              <EmptyState
                compact
                illustration={<Scene name="calendar-empty" />}
                title="Nothing due soon"
                description="Tests and assignments due in the next two weeks show here."
              />
            ) : (
              <ul className="divide-border divide-y">
                {overview.upcoming.map((item) => {
                  const Icon = item.kind === "test" ? Pencil : Hourglass;
                  return (
                    <li key={`${item.kind}-${item.id}`} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                      <div className="bg-brand-terracotta/12 text-brand-terracotta flex size-9 shrink-0 items-center justify-center rounded-md">
                        <Icon className="size-4" />
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                        <p className="text-muted-foreground truncate text-xs">
                          {item.courseName} · {item.kind === "test" ? "Test" : "Assignment"} · {upcomingStatusLabel(item)}
                        </p>
                      </div>
                      <Badge variant={isHandedIn(item.status) ? "soft" : "secondary"} className="shrink-0 tabular-nums">
                        {shortDate(item.dueDate)}
                      </Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </section>

        <section className="space-y-4">
          <h2 className="text-foreground text-base font-semibold">Recent marks</h2>
          <Card className="overflow-hidden p-0">
            {overview.marks.length === 0 ? (
              <EmptyState
                compact
                illustration={<Scene name="nothing-to-grade" />}
                title="No marks yet"
                description="When a tutor marks their work, the mark shows here."
              />
            ) : (
              <ul className="divide-border divide-y">
                {overview.marks.map((m) => (
                  <li key={m.id} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                    <div className="bg-brand-terracotta/12 text-brand-terracotta flex size-9 shrink-0 items-center justify-center rounded-md">
                      <GraduationCap className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="truncate text-sm font-medium text-foreground">{m.title}</p>
                      <p className="text-muted-foreground truncate text-xs">
                        {m.courseName} · {shortDate(m.date)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <Badge variant={m.percent >= 50 ? "soft" : "secondary"} className="hidden tabular-nums sm:inline-flex">
                        {m.percent}%
                      </Badge>
                      <span className="font-display tabular-nums text-foreground text-sm">
                        {m.score}
                        <span className="text-muted-foreground"> / {m.outOf}</span>
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      </div>

      <FamilyReports reports={reports} locale={dateCtx.locale} />

      {practice.length ? (
        <section className="space-y-4">
          <h2 className="text-foreground text-base font-semibold">Practice</h2>
          <Card className="overflow-hidden p-0">
            <ul className="divide-border divide-y">
              {practice.map(({ id, name, summary, weak }) => (
                <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1 basis-48 space-y-0.5">
                    <p className="truncate text-sm font-medium text-foreground">{name}</p>
                    <p className="text-muted-foreground text-xs">
                      {summary.answered} of {summary.questions} questions practised · {summary.known} known
                      {summary.lastAt ? ` · last practised ${shortDate(summary.lastAt)}` : ""}
                    </p>
                  </div>
                  {summary.accuracy !== null ? (
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                      {Math.round(summary.accuracy * 100)}% of answers right
                    </span>
                  ) : null}
                  {weak.length ? (
                    <div className="basis-full space-y-1 pt-1">
                      <p className="text-muted-foreground text-xs font-medium">Topics to work on</p>
                      <WeakSpotList weak={weak} />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
          <p className="text-muted-foreground text-xs">
            Practice doesn&apos;t count towards marks. Topics to work on come from practice and marked tests, the same ones {child.name.split(" ")[0]} sees.
          </p>
        </section>
      ) : null}

      {places.length ? (
        <section className="space-y-4">
          <h2 className="text-foreground text-base font-semibold">Leaderboards</h2>
          <Card className="overflow-hidden p-0">
            <ul className="divide-border divide-y">
              {places.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1 basis-48 space-y-0.5">
                    <p className="text-foreground truncate text-sm font-medium">{p.title}</p>
                    {p.detail ? <p className="text-muted-foreground text-xs">{p.detail}</p> : null}
                  </div>
                  <span className="text-foreground shrink-0 text-sm font-medium tabular-nums">{p.place}</span>
                </li>
              ))}
            </ul>
          </Card>
          <p className="text-muted-foreground text-xs">Your child&apos;s place on each board their tutors run. You see the place, not the other students.</p>
        </section>
      ) : null}

      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-foreground text-base font-semibold">Attendance</h2>
          <Link href={calendarRoutes.view({ view: "agenda", child: userId })} className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm">
            <CalendarDays className="size-3.5" />
            {child.name.split(" ")[0]}&apos;s calendar
          </Link>
        </div>
        <AttendanceHistory
          rows={(attendance?.data ?? []) as HistoryRow[]}
          timeZone={dateCtx.timeZone}
          locale={dateCtx.locale}
          empty={
            <EmptyState
              compact
              illustration={<Scene name="calendar-empty" />}
              title="No attendance yet"
              description="When a tutor marks a session, it shows here."
            />
          }
        />
      </section>

      <Card className="divide-border divide-y p-0">
        <Link href={bookingRoutes.home} className="hover:bg-muted/40 flex items-center gap-3 px-5 py-3 text-sm transition-colors">
          <CalendarCheck className="text-brand-terracotta size-4" />
          Extra lessons for {child.name.split(" ")[0]}
        </Link>
        <Link href="/dashboard/fees" className="hover:bg-muted/40 flex items-center gap-3 px-5 py-3 text-sm transition-colors">
          <Receipt className="text-brand-terracotta size-4" />
          Fees for {child.name.split(" ")[0]}
        </Link>
        {assistant || chats.length > 0 ? (
          <Link href={studyRoutes.childChats(userId)} className="hover:bg-muted/40 flex items-center gap-3 px-5 py-3 text-sm transition-colors">
            <MessagesSquare className="text-brand-terracotta size-4" />
            {child.name.split(" ")[0]}&apos;s study chats
          </Link>
        ) : null}
        {assistant ? (
          <Link href={studyRoutes.childCredits(userId)} className="hover:bg-muted/40 flex items-center gap-3 px-5 py-3 text-sm transition-colors">
            <Sparkles className="text-brand-terracotta size-4" />
            Study credits for {child.name.split(" ")[0]}
          </Link>
        ) : null}
      </Card>
    </PageFrame>
  );
}
