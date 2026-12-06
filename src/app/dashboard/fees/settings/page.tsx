/**
 * /dashboard/fees/settings: each course's fee settings (listFeeSchedules,
 * upsertFeeSchedule; a/ux/04 §6). Staff with fees.manage; a tutor whose
 * fees permission is scoped sees their own courses.
 */

import { notFound, redirect } from "next/navigation";
import { Settings2 } from "lucide-react";

import { StatusChip } from "@/components/shell/status-chip";
import { PageFrame, PageTitle } from "@/components/shell/page-frame";
import { EmptyState } from "@/components/ui/empty-state";
import { isBillingEnabled } from "@/features/billing/errors";
import { feeCourses } from "@/features/courses/fee-courses";
import { FeeScheduleButton } from "@/features/courses/components/fee-schedules";
import { SCHEDULE_KIND, type ScheduleKind } from "@/features/courses/lib/fee-schedule-ui";
import { FEES_PATH } from "@/features/courses/components/fees-list";
import { formatRand } from "@/features/courses/lib/billing-ui";
import { listFeeSchedules } from "@/features/payments/fee-queries";
import { can, getViewer } from "@/lib/viewer";

export const metadata = { title: "Fee settings" };

export default async function FeeSettingsPage() {
  if (!isBillingEnabled()) notFound();
  const viewer = await getViewer();
  if (!viewer) redirect("/auth");
  if (!viewer.workspace || !can(viewer, "fees.manage")) notFound();
  const [rows, courses] = await Promise.all([listFeeSchedules(), feeCourses(viewer)]);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <PageFrame type="list" breadcrumb={[{ label: "Fees", href: FEES_PATH }, { label: "Fee settings" }]} actions={<FeeScheduleButton courses={courses} />}>
      <PageTitle
        icon={<Settings2 />}
        title="Fee settings"
        description="What each course costs. A monthly fee is sent to parents automatically on its billing day; a setting for one student replaces the course's for them."
      />
      {rows.length === 0 ? (
        <EmptyState compact title="No fee settings yet" description="Add one for a course, and its monthly fees go out on their own." />
      ) : (
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[46rem] text-sm">
            <thead className="text-muted-foreground border-border border-b text-left text-xs">
              <tr>
                <th className="py-2 pr-3 font-medium">Course</th>
                <th className="py-2 pr-3 font-medium">For</th>
                <th className="py-2 pr-3 font-medium">Description</th>
                <th className="py-2 pr-3 font-medium">How often</th>
                <th className="py-2 pr-3 text-right font-medium">Amount</th>
                <th className="py-2 pr-3 font-medium">State</th>
                <th className="py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {rows.map((s) => {
                const ended = !s.active || (s.endsOn != null && s.endsOn.slice(0, 10) < today);
                const kind = s.kind as ScheduleKind;
                return (
                  <tr key={s.id} className={ended ? "text-muted-foreground" : undefined}>
                    <td className="py-2 pr-3">{s.courseName}</td>
                    <td className="py-2 pr-3">{s.learnerName ?? "Every student"}</td>
                    <td className="py-2 pr-3">{s.description}</td>
                    <td className="py-2 pr-3">
                      {SCHEDULE_KIND[kind] ?? s.kind}
                      {kind === "MONTHLY" && s.billingDay ? `, on the ${s.billingDay}${ordinal(s.billingDay)}` : ""}
                      {kind === "LESSON_PACK" && s.lessonsInPack ? `, ${s.lessonsInPack} lessons` : ""}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatRand(s.amountCents)}</td>
                    <td className="py-2 pr-3">
                      <StatusChip tone={ended ? "neutral" : "success"}>{ended ? "Ended" : s.startsOn.slice(0, 10) > today ? `From ${s.startsOn.slice(0, 10)}` : "In use"}</StatusChip>
                    </td>
                    <td className="py-2 text-right">
                      <FeeScheduleButton
                        courses={courses}
                        schedule={{
                          id: s.id, courseId: s.courseId, learnerId: s.learnerId, kind, amountCents: s.amountCents, lessonsInPack: s.lessonsInPack,
                          description: s.description, billingDay: s.billingDay, startsOn: s.startsOn, endsOn: s.endsOn,
                        }}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </PageFrame>
  );
}

function ordinal(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return "th";
  return ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
}
