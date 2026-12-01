/**
 * /dashboard/students/[learnerId] — a student's profile (#174; a/ux/01,
 * section 7): the Sign-in tab (new code), the Parents tab (link, unlink),
 * the Lessons tab (prepaid lessons left, `fees.manage`) and the Account tab
 * (#182: data export, deletion on a parent's request). `?tab=parents`,
 * `?tab=lessons` or `?tab=account` opens that tab.
 */

import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { DataExportButton, StudentDeletionPanel } from "@/components/account/account-settings";
import { PageFrame, PageTitle } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ParentsPanel, SignInPanel, type ParentRow } from "@/features/courses/components/accounts/student-account-panels";
import { getRosterStudent } from "@/features/courses/lib/roster";
import { staffCredits } from "@/features/events/bookings";
import { StaffCredits } from "@/features/events/components/booking/credits";
import { bookingRoutes } from "@/features/events/lib/booking-ui";
import { listParents } from "@/features/users/account-actions";
import { DELETION_GRACE_DAYS } from "@/features/users/deletion";
import { can, getViewer } from "@/lib/viewer";
import { prisma } from "@/lib/db";
import { WeakSpotList } from "@/features/assessments/components/weak-spots";
import { weakSpotsForStaff } from "@/features/assessments/practice-queries";

export const metadata = { title: "Student" };

interface PageProps {
  params: Promise<{ learnerId: string }>;
  searchParams: Promise<{ tab?: string }>;
}

export default async function StudentProfilePage({ params, searchParams }: PageProps) {
  const viewer = await getViewer();
  if (!viewer) redirect("/auth");
  if (!viewer.workspace || !can(viewer, "learners.invite")) redirect("/dashboard");

  const [{ learnerId }, { tab }] = await Promise.all([params, searchParams]);
  const student = await getRosterStudent(viewer, learnerId);
  if (!student) notFound();

  const credits = await staffCredits(viewer, learnerId);
  // Weak spots per course, for staff who see marks (contracts/practice.md, Draft 3).
  const seesMarks = can(viewer, "grades.view");
  const studentRow = seesMarks ? await prisma.student.findUnique({ where: { userId: student.userId }, select: { id: true } }) : null;
  const weak = studentRow ? await weakSpotsForStaff(studentRow.id, student.courses) : null;
  const canLink = can(viewer, "guardians.link");
  const parentsRes = canLink ? await listParents({ learnerId }) : null;
  const parents: ParentRow[] = (parentsRes?.data ?? []).map((p) => ({
    ...p,
    linkedAt: typeof p.linkedAt === "string" ? p.linkedAt : new Date(p.linkedAt).toISOString(),
  }));

  return (
    <PageFrame
      type="record"
      breadcrumb={[{ label: "Students", href: "/dashboard/students" }, { label: student.name }]}
      status={student.deleteOn ? <StatusChip tone="danger">Deletion pending</StatusChip> : undefined}
    >
      <PageTitle
        title={student.name}
        description={
          <>
            {student.courses.length ? student.courses.map((c) => c.name).join(", ") : "Not on a course"}
            {student.isMinor ? " · Under 18" : ""}
          </>
        }
      />

      <Tabs
        defaultValue={
          tab === "parents" && canLink ? "parents" : tab === "lessons" && credits ? "lessons" : tab === "practice" && weak ? "practice" : tab === "account" ? "account" : "sign-in"
        }
      >
        <TabsList>
          <TabsTrigger value="sign-in">Sign-in</TabsTrigger>
          {canLink ? <TabsTrigger value="parents">Parents</TabsTrigger> : null}
          {credits ? <TabsTrigger value="lessons">Lessons</TabsTrigger> : null}
          {weak ? <TabsTrigger value="practice">Practice</TabsTrigger> : null}
          <TabsTrigger value="account">Account</TabsTrigger>
        </TabsList>
        <TabsContent value="sign-in" className="pt-3">
          <SignInPanel
            userId={student.userId}
            name={student.name}
            workspaceName={viewer.workspace.name}
            username={student.username}
            email={student.email}
            awaitingFirstSignIn={student.awaitingFirstSignIn}
            managed={student.managed}
          />
        </TabsContent>
        {canLink ? (
          <TabsContent value="parents" className="pt-3">
            {parentsRes?.data ? (
              <ParentsPanel learnerId={student.learnerId} studentName={student.name} workspaceName={viewer.workspace.name} parents={parents} />
            ) : (
              <p role="alert" className="text-muted-foreground text-sm">
                We couldn&apos;t load this student&apos;s parents just now. Refresh to try again.
              </p>
            )}
          </TabsContent>
        ) : null}
        {credits ? (
          <TabsContent value="lessons" className="space-y-3 pt-3">
            <p className="text-muted-foreground max-w-prose text-sm">Prepaid lessons left for bookings. Packs paid through Nexa are added for you.</p>
            {credits.length > 0 ? (
              <StaffCredits learnerId={student.learnerId} studentName={student.name} courses={credits} />
            ) : (
              <p className="text-muted-foreground text-sm">Not on a course you manage fees for.</p>
            )}
            <Button asChild size="sm" variant="outline">
              <Link href={bookingRoutes.book({ student: student.learnerId })}>Book a lesson</Link>
            </Button>
          </TabsContent>
        ) : null}
        {weak ? (
          <TabsContent value="practice" className="space-y-4 pt-3">
            <p className="text-muted-foreground max-w-prose text-sm">
              The topics {student.name.split(" ")[0]} finds hardest, from their practice and their released test marks. They see the same list, with a
              short session on these topics.
            </p>
            {weak.length ? (
              <ul className="space-y-4">
                {weak.map((c) => (
                  <li key={c.id} className="space-y-1.5">
                    <h3 className="text-foreground text-sm font-medium">{c.name}</h3>
                    <WeakSpotList weak={c.weak} className="max-w-md" />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm">No weak spots yet. They show once there&apos;s enough practice or marked work on a topic.</p>
            )}
          </TabsContent>
        ) : null}
        <TabsContent value="account" className="space-y-8 pt-3">
          <section className="space-y-2">
            <h2 className="text-foreground text-base font-semibold">Their data</h2>
            <p className="text-muted-foreground text-sm">
              A file with everything Nexa holds about {student.name}, to pass on to them or their parent. One download a day.
            </p>
            <DataExportButton userId={student.userId} label="Export data" />
          </section>
          <section className="space-y-2">
            <h2 className="text-foreground text-base font-semibold">Delete account</h2>
            <StudentDeletionPanel
              userId={student.userId}
              name={student.name}
              managed={student.managed}
              deleteOn={student.deleteOn}
              graceDays={DELETION_GRACE_DAYS}
            />
          </section>
        </TabsContent>
      </Tabs>
    </PageFrame>
  );
}
