/**
 * Global search — the header search box.
 *
 * One query per content type, each scoped to what the signed-in user can
 * open:
 *   - STUDENT: courses they're enrolled in, and the lessons, active tests,
 *     active assignments and events of those courses.
 *   - TUTOR: the courses they own and everything inside them.
 *   - ADMIN: accounts, workspaces, platform and fee invoices, payments and
 *     discount codes, by name, email, number, reference or exact id.
 *   - PARENT: nothing yet — the parent portal has no content pages.
 *
 * Every hit carries the href of the page that role should land on, so the
 * client just renders links. Matching is a case-insensitive substring on
 * titles (and descriptions where they're short enough to be useful).
 */

import "server-only";

import type { Session } from "@/lib/auth";

import { prisma } from "@/lib/db";
import { enrolledStudent, openEnrollmentCount, ownerTutor, tutorOf } from "@/features/courses/lib/tenancy-where";
import { getCourseScope } from "@/features/courses/course-access";
import { manageableBy } from "@/features/courses/lib/course-access";

import type { SearchGroup, SearchHit } from "./schemas";
import { assignmentRoutes } from "@/features/assignments/routes";
import { adminRoutes } from "@/components/admin/routes";

/** Hits per group — the dropdown is a jump list, not a results page. */
const PER_GROUP = 5;

const ci = (q: string) => ({ contains: q, mode: "insensitive" as const });

export async function searchForUser(
  session: Session,
  rawQuery: string,
): Promise<SearchGroup[]> {
  const q = rawQuery.trim();
  if (q.length < 2) return [];

  switch (session.user.role) {
    case "STUDENT":
      return searchAsStudent(session.user.email, q);
    case "TUTOR":
      return searchAsTutor(session.user.id, q);
    case "ADMIN":
      return searchAsAdmin(q);
    default:
      return [];
  }
}

/* ------------------------------------------------------------------------- */
/* Student                                                                    */
/* ------------------------------------------------------------------------- */

async function searchAsStudent(email: string, q: string): Promise<SearchGroup[]> {
  const student = await prisma.student.findUnique({
    where: { email },
    select: { id: true },
  });
  if (!student) return [];

  const enrolled = enrolledStudent(student.id);

  const [courses, lessons, tests, assignments, events] = await Promise.all([
    prisma.course.findMany({
      where: { ...enrolled, OR: [{ name: ci(q) }, { description: ci(q) }] },
      select: { id: true, name: true, ownerMembership: ownerTutor },
      orderBy: { name: "asc" },
      take: PER_GROUP,
    }),
    prisma.lesson.findMany({
      // Group headings (NONE) have no page of their own to open.
      where: { course: enrolled, type: { not: "NONE" }, title: ci(q) },
      select: { id: true, title: true, course: { select: { id: true, name: true } } },
      orderBy: { title: "asc" },
      take: PER_GROUP,
    }),
    prisma.test.findMany({
      where: {
        course: enrolled,
        isActive: true,
        OR: [{ title: ci(q) }, { description: ci(q) }],
      },
      select: {
        id: true,
        title: true,
        course: { select: { name: true } },
        submissions: {
          where: { studentId: student.id },
          select: { status: true },
          take: 1,
        },
      },
      orderBy: { dueDate: "asc" },
      take: PER_GROUP,
    }),
    prisma.submission.findMany({
      where: {
        course: enrolled,
        isActive: true,
        OR: [{ title: ci(q) }, { description: ci(q) }],
      },
      select: { id: true, title: true, course: { select: { name: true } } },
      orderBy: { dueDate: "asc" },
      take: PER_GROUP,
    }),
    searchEvents({ course: enrolled }, q),
  ]);

  return compact([
    group("courses", "Courses", courses.map((c) => ({
      id: c.id,
      title: c.name,
      subtitle: tutorOf(c)?.fullName ?? "",
      href: `/dashboard/courses/${c.id}`,
    }))),
    group("lessons", "Lessons", lessons.map((l) => ({
      id: l.id,
      title: l.title,
      subtitle: l.course.name,
      href: `/dashboard/courses/lessons/${l.course.id}/${l.id}`,
    }))),
    group("tests", "Tests", tests.map((t) => {
      // Same routing as the tests list: finished attempts open the review,
      // anything else the pre-test page.
      const status = t.submissions[0]?.status;
      const done = status === "GRADED" || status === "SUBMITTED";
      return {
        id: t.id,
        title: t.title,
        subtitle: t.course.name,
        href: done ? `/dashboard/tests/review/${t.id}` : `/dashboard/tests/pre-test/${t.id}`,
      };
    })),
    group("assignments", "Assignments", assignments.map((s) => ({
      id: s.id,
      title: s.title,
      subtitle: s.course.name,
      href: assignmentRoutes.detail(s.id),
    }))),
    group("events", "Events", events),
  ]);
}

/* ------------------------------------------------------------------------- */
/* Tutor                                                                      */
/* ------------------------------------------------------------------------- */

async function searchAsTutor(userId: string, q: string): Promise<SearchGroup[]> {
  // Courses the user may open: an owner or admin sees every course in the
  // workspace, a branch role its branches, anyone else what they teach.
  const owned = manageableBy(await getCourseScope(userId, "content.view"));

  const [courses, lessons, tests, assignments, events] = await Promise.all([
    prisma.course.findMany({
      where: { ...owned, OR: [{ name: ci(q) }, { description: ci(q) }] },
      select: { id: true, name: true, _count: { select: openEnrollmentCount } },
      orderBy: { name: "asc" },
      take: PER_GROUP,
    }),
    prisma.lesson.findMany({
      where: { course: owned, title: ci(q) },
      select: { id: true, title: true, course: { select: { id: true, name: true } } },
      orderBy: { title: "asc" },
      take: PER_GROUP,
    }),
    prisma.test.findMany({
      where: { course: owned, OR: [{ title: ci(q) }, { description: ci(q) }] },
      select: { id: true, title: true, course: { select: { name: true } } },
      orderBy: { dueDate: "desc" },
      take: PER_GROUP,
    }),
    prisma.submission.findMany({
      where: { course: owned, OR: [{ title: ci(q) }, { description: ci(q) }] },
      select: { id: true, title: true, course: { select: { name: true } } },
      orderBy: { dueDate: "desc" },
      take: PER_GROUP,
    }),
    searchEvents({ course: owned }, q),
  ]);

  return compact([
    group("courses", "Courses", courses.map((c) => ({
      id: c.id,
      title: c.name,
      subtitle: `${c._count.enrollments} student${c._count.enrollments === 1 ? "" : "s"}`,
      href: `/dashboard/manage-courses/${c.id}`,
    }))),
    group("lessons", "Lessons", lessons.map((l) => ({
      id: l.id,
      title: l.title,
      subtitle: l.course.name,
      href: `/dashboard/manage-courses/lessons/${l.course.id}?lesson=${l.id}`,
    }))),
    group("tests", "Tests", tests.map((t) => ({
      id: t.id,
      title: t.title,
      subtitle: t.course.name,
      href: `/dashboard/tutor-tests/${t.id}/submissions`,
    }))),
    group("assignments", "Assignments", assignments.map((s) => ({
      id: s.id,
      title: s.title,
      subtitle: s.course.name,
      href: assignmentRoutes.detail(s.id),
    }))),
    group("events", "Events", events),
  ]);
}

/* ------------------------------------------------------------------------- */
/* Admin                                                                      */
/* ------------------------------------------------------------------------- */

async function searchAsAdmin(q: string): Promise<SearchGroup[]> {
  // Nexa staff paste ids, emails, invoice numbers and payment references, so
  // an exact id matches in every table as well as names by substring.
  const id = /^[a-z0-9]{20,40}$/i.test(q) ? q : null;
  const upper = q.toUpperCase();
  const [users, workspaces, invoices, feeInvoices, payments, codes] = await Promise.all([
    prisma.user.findMany({
      where: { OR: [{ name: ci(q) }, { email: ci(q) }, { username: ci(q) }, ...(id ? [{ id }] : [])] },
      select: { id: true, name: true, email: true, role: true, deletedAt: true },
      orderBy: { name: "asc" },
      take: PER_GROUP * 2,
    }),
    prisma.workspace.findMany({
      where: { OR: [{ name: ci(q) }, { slug: ci(q) }, ...(id ? [{ id }] : [])] },
      select: { id: true, name: true, slug: true, kind: true, billingState: true },
      orderBy: { name: "asc" },
      take: PER_GROUP,
    }),
    prisma.platformInvoice.findMany({
      where: { OR: [{ number: ci(q) }, ...(id ? [{ id }] : [])] },
      select: { id: true, number: true, status: true, totalCents: true, workspace: { select: { name: true } } },
      orderBy: { issuedAt: "desc" },
      take: PER_GROUP,
    }),
    prisma.invoice.findMany({
      where: { OR: [{ number: ci(q) }, ...(id ? [{ id }] : [])] },
      select: { id: true, number: true, status: true, totalCents: true, studentUserId: true, workspace: { select: { name: true } } },
      orderBy: { issuedAt: "desc" },
      take: PER_GROUP,
    }),
    prisma.payment.findMany({
      where: { OR: [{ reference: ci(q) }, ...(id ? [{ id }] : [])] },
      select: { id: true, reference: true, status: true, amountCents: true, purpose: true, payerUserId: true, workspaceId: true },
      orderBy: { createdAt: "desc" },
      take: PER_GROUP,
    }),
    prisma.discountCode.findMany({
      where: { OR: [{ code: { contains: upper } }, { description: ci(q) }, ...(id ? [{ id }] : [])] },
      select: { id: true, code: true, description: true, active: true },
      orderBy: { createdAt: "desc" },
      take: PER_GROUP,
    }),
  ]);
  const rand = (cents: number) => `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const word = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

  return compact([
    group("users", "Accounts", users.map((u) => ({
      id: u.id,
      title: u.name || u.email,
      subtitle: `${word(u.role)} · ${u.email}${u.deletedAt ? " · deleted" : ""}`,
      href: adminRoutes.account(u.id),
    }))),
    group("workspaces", "Workspaces", workspaces.map((w) => ({
      id: w.id,
      title: w.name,
      subtitle: `${w.kind === "ORGANISATION" ? "Organisation" : "Solo tutor"} · ${word(w.billingState)} · ${w.slug}`,
      href: adminRoutes.workspace(w.id),
    }))),
    group("invoices", "Platform invoices", invoices.map((i) => ({
      id: i.id,
      title: i.number,
      subtitle: `${i.workspace.name} · ${word(i.status)} · ${rand(i.totalCents)}`,
      href: adminRoutes.invoice(i.id),
    }))),
    group("fees", "Parent fee invoices", feeInvoices.map((i) => ({
      id: i.id,
      title: i.number,
      subtitle: `${i.workspace.name} · ${word(i.status)} · ${rand(i.totalCents)}`,
      href: adminRoutes.fee(i.id),
    }))),
    group("payments", "Payments", payments.map((p) => ({
      id: p.id,
      title: p.reference,
      subtitle: `${word(p.purpose)} · ${word(p.status)} · ${rand(p.amountCents)}`,
      href: adminRoutes.payment(p.id),
    }))),
    group("codes", "Discount codes", codes.map((c) => ({
      id: c.id,
      title: c.code,
      subtitle: `${c.active ? "Active" : "Off"} · ${c.description}`,
      href: `${adminRoutes.redemptions}?discountCodeId=${encodeURIComponent(c.id)}`,
    }))),
  ]);
}

/* ------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* ------------------------------------------------------------------------- */

async function searchEvents(
  scope: { course: Record<string, unknown> },
  q: string,
): Promise<SearchHit[]> {
  const events = await prisma.courseEvent.findMany({
    where: { ...scope, OR: [{ title: ci(q) }, { description: ci(q) }] },
    select: { id: true, title: true, course: { select: { name: true } } },
    orderBy: { date: "desc" },
    take: PER_GROUP,
  });
  // The calendar has no per-event page; the list view is the closest
  // place an event can be found by eye.
  return events.map((e) => ({
    id: e.id,
    title: e.title,
    subtitle: e.course.name,
    href: "/dashboard/calendar?view=list",
  }));
}

function group(key: string, label: string, hits: SearchHit[]): SearchGroup {
  return { key, label, hits };
}

function compact(groups: SearchGroup[]): SearchGroup[] {
  return groups.filter((g) => g.hits.length > 0);
}
