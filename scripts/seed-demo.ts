/**
 * A demo organisation on PREVIEW, for recording a walk-through of the
 * whole product: every role has something to show on every page.
 *
 *   npx tsx scripts/seed-demo.ts            # wipe the previous demo, then seed
 *   npx tsx scripts/seed-demo.ts --wipe     # only wipe
 *
 * Re-runnable (a re-run signs the demo accounts out). It owns only its own rows: users `demo.*@example.test` and
 * workspaces with slug `demo-*`. Everything else in Preview (the
 * seed-preview accounts included) is left alone. Same target guard as
 * scripts/seed-fake.ts: never production.
 *
 * One password for every demo account, from DEMO_USER_PASSWORD or the
 * git-ignored `.env.demo-accounts` (created on the first run with a random
 * password), which also lists the accounts. Never commit it.
 *
 * Brightside Tutoring (made up; @example.test receives no mail), Pro, paid:
 *   Branches  Rosebank (live), Pretoria East (pilot); a team in each
 *   Staff     owner, admin, two tutors, an assistant tutor, support staff
 *   Courses   Grade 11 Mathematics (CAPS, topics, practice, past marks),
 *             Coding with Python, English essay writing (AI-suggested
 *             marks), Music theory (lesson packs and bookings)
 *   Students  eight, one adult who pays their own fees; one struggling
 *   Parents   one with two children, one with one
 *   Admin     Nexa staff in four roles and seven more workspaces in every
 *             billing state, for the admin console: scripts/seed-demo-admin.ts
 *   And       tests open and marked, assignments, a weekly timetable with
 *             attendance, gradebook weights, a released term report,
 *             leaderboards, practice history, study chats, at-risk alerts,
 *             fees paid, due and overdue, lesson credits and bookings,
 *             timesheets, cover, enquiries, a staff review, join requests,
 *             referrals, a support query, notifications.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

import bcrypt from "bcryptjs";

import { PrismaClient, type QuestionType } from "../src/generated/prisma";
import { SERVICES } from "../src/features/billing/catalogue";
import { occurrenceKey } from "../src/features/staff/timesheet-math";
import { checkTarget } from "./seed-fake";
import { seedAdmin, wipeAdmin } from "./seed-demo-admin";

const DOMAIN = "@example.test";
const ENV_FILE = ".env.demo-accounts";
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date();
const at = (days: number, hour?: number, minute = 0) => {
  const d = new Date(NOW.getTime() + days * DAY);
  // Hours are South African time (UTC+2, no daylight saving).
  if (hour !== undefined) d.setUTCHours(hour - 2, minute, 0, 0);
  return d;
};
const dateOnly = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

const prisma = new PrismaClient();

/* ------------------------------------------------------------------------- */
/* Wipe: only the demo's own rows, children first.                            */
/* ------------------------------------------------------------------------- */

async function wipe() {
  await wipeAdmin(prisma);
  const users = (await prisma.user.findMany({ where: { email: { startsWith: "demo.", endsWith: DOMAIN } }, select: { id: true } })).map((u) => u.id);
  const ws = (await prisma.workspace.findMany({ where: { slug: { startsWith: "demo-" } }, select: { id: true } })).map((w) => w.id);
  const courses = (await prisma.course.findMany({ where: { workspaceId: { in: ws } }, select: { id: true } })).map((c) => c.id);
  const students = (await prisma.student.findMany({ where: { userId: { in: users } }, select: { id: true } })).map((s) => s.id);
  const payments = (await prisma.payment.findMany({ where: { OR: [{ workspaceId: { in: ws } }, { payerUserId: { in: users } }] }, select: { id: true } })).map((p) => p.id);
  const inCourse = { courseId: { in: courses } };

  // Assessments and practice.
  await prisma.leaderboardPoints.deleteMany({ where: { leaderboard: { workspaceId: { in: ws } } } });
  await prisma.leaderboardCourse.deleteMany({ where: { leaderboard: { workspaceId: { in: ws } } } });
  await prisma.leaderboard.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.practiceDay.deleteMany({ where: { OR: [inCourse, { studentId: { in: students } }] } });
  await prisma.practiceReview.deleteMany({ where: { OR: [{ item: { set: inCourse } }, { studentId: { in: students } }] } });
  await prisma.practiceItem.deleteMany({ where: { set: inCourse } });
  await prisma.practiceSet.deleteMany({ where: inCourse });
  await prisma.bankQuestion.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.aiMarkSuggestion.deleteMany({ where: { testSubmission: { test: inCourse } } });
  await prisma.questionGrade.deleteMany({ where: { OR: [{ testSubmission: { test: inCourse } }, { submissionEntry: { submission: inCourse } }] } });
  await prisma.grade.deleteMany({ where: { OR: [inCourse, { studentId: { in: students } }] } });
  await prisma.testSubmission.deleteMany({ where: { OR: [{ test: inCourse }, { studentId: { in: students } }] } });
  await prisma.testQuestion.updateMany({ where: { test: inCourse }, data: { parentId: null } });
  await prisma.testQuestion.deleteMany({ where: { test: inCourse } });
  await prisma.timeAccommodation.deleteMany({ where: inCourse });
  await prisma.test.deleteMany({ where: inCourse });
  await prisma.submissionEntry.deleteMany({ where: { OR: [{ submission: inCourse }, { studentId: { in: students } }] } });
  await prisma.submission.deleteMany({ where: inCourse });
  await prisma.reportCourseComment.deleteMany({ where: { term: { workspaceId: { in: ws } } } });
  await prisma.reportOverallComment.deleteMany({ where: { term: { workspaceId: { in: ws } } } });
  await prisma.reportTerm.deleteMany({ where: { workspaceId: { in: ws } } });
  // Lessons, calendar, chats.
  await prisma.lessonCompletion.deleteMany({ where: { OR: [{ lesson: inCourse }, { studentId: { in: students } }] } });
  await prisma.lesson.updateMany({ where: inCourse, data: { parentId: null } });
  await prisma.lesson.deleteMany({ where: inCourse });
  await prisma.coverRequest.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.courseEvent.deleteMany({ where: inCourse });
  await prisma.studyMessage.deleteMany({ where: { chat: { workspaceId: { in: ws } } } });
  await prisma.studyChat.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.riskAlert.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: users } }, inCourse] } });
  await prisma.supportMessage.deleteMany({ where: { query: { OR: [{ workspaceId: { in: ws } }, { requesterUserId: { in: users } }] } } });
  await prisma.supportQuery.deleteMany({ where: { OR: [{ workspaceId: { in: ws } }, { requesterUserId: { in: users } }] } });
  // Money (Restrict relations), then billing.
  await prisma.outboundEmail.deleteMany({ where: { OR: [{ workspaceId: { in: ws } }, { userId: { in: users } }] } });
  await prisma.auditLog.deleteMany({ where: { OR: [{ workspaceId: { in: ws } }, { actorUserId: { in: users } }] } });
  await prisma.paymentAllocation.deleteMany({ where: { paymentId: { in: payments } } });
  await prisma.invoice.updateMany({ where: { workspaceId: { in: ws } }, data: { lockedByPaymentId: null } });
  await prisma.refund.deleteMany({ where: { paymentId: { in: payments } } });
  await prisma.payment.deleteMany({ where: { id: { in: payments } } });
  await prisma.offsitePayment.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.lessonCredit.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.booking.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.invoiceLine.deleteMany({ where: { invoice: { workspaceId: { in: ws } } } });
  await prisma.invoice.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.feeSchedule.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.payoutAccount.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.seatCharge.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.billingPeriod.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.platformInvoiceLine.deleteMany({ where: { invoice: { workspaceId: { in: ws } } } });
  await prisma.platformInvoice.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.subscription.deleteMany({ where: { workspaceId: { in: ws } } });
  // Tenancy, then people.
  await prisma.joinRequest.deleteMany({ where: { OR: [{ workspaceId: { in: ws } }, { studentUserId: { in: users } }] } });
  await prisma.referral.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.referralCode.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.courseListing.deleteMany({ where: inCourse });
  await prisma.courseService.deleteMany({ where: inCourse });
  await prisma.enrollment.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.courseStaff.deleteMany({ where: inCourse });
  await prisma.course.deleteMany({ where: { id: { in: courses } } });
  await prisma.guardianship.deleteMany({ where: { OR: [{ guardianUserId: { in: users } }, { studentUserId: { in: users } }] } });
  await prisma.learner.deleteMany({ where: { OR: [{ workspaceId: { in: ws } }, { userId: { in: users } }] } });
  await prisma.membership.deleteMany({ where: { OR: [{ workspaceId: { in: ws } }, { userId: { in: users } }] } });
  await prisma.workspace.deleteMany({ where: { id: { in: ws } } });
  await prisma.student.deleteMany({ where: { id: { in: students } } });
  await prisma.tutor.deleteMany({ where: { userId: { in: users } } });
  await prisma.activityLog.deleteMany({ where: { userId: { in: users } } });
  await prisma.userPreferences.deleteMany({ where: { userId: { in: users } } });
  await prisma.account.deleteMany({ where: { userId: { in: users } } });
  await prisma.session.deleteMany({ where: { userId: { in: users } } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  console.log(`wiped: ${users.length} users, ${ws.length} workspaces, ${courses.length} courses, ${payments.length} payments`);
}

/* ------------------------------------------------------------------------- */
/* People                                                                     */
/* ------------------------------------------------------------------------- */

type Ctx = { hash: string; accounts: Array<[string, string]> };

async function person(ctx: Ctx, key: string, name: string, role: "TUTOR" | "STUDENT" | "PARENT" | "ADMIN", note: string) {
  const email = `demo.${key}${DOMAIN}`;
  const u = await prisma.user.create({ data: { name, email, password: ctx.hash, role, emailVerified: new Date(), emailConfirmed: true } });
  await prisma.account.create({ data: { providerId: "credential", accountId: u.id, userId: u.id, password: ctx.hash } });
  ctx.accounts.push([email, note]);
  return u;
}

/* ------------------------------------------------------------------------- */
/* Questions                                                                  */
/* ------------------------------------------------------------------------- */

type Q = {
  type: QuestionType;
  question: string;
  points: number;
  options?: string[];
  answer?: unknown;
  matchPairs?: Array<{ left: string; right: string }>;
  reorderItems?: string[];
  blankCount?: number;
  language?: string;
  topics?: string[];
  sub?: Q[];
};

/** Leaf questions in order, with their database ids. */
type Leaf = { id: string; q: Q };

async function addQuestions(testId: string, qs: Q[], parentId: string | null = null): Promise<Leaf[]> {
  const leaves: Leaf[] = [];
  for (const [order, q] of qs.entries()) {
    const row = await prisma.testQuestion.create({
      data: {
        testId, parentId, order, question: q.question, type: q.type, points: q.sub ? 0 : q.points,
        options: q.options ?? [], answer: (q.answer ?? undefined) as never, matchPairs: (q.matchPairs ?? undefined) as never,
        reorderItems: q.reorderItems ?? [], blankCount: q.blankCount ?? null, language: q.language ?? null, topics: q.topics ?? [],
      },
      select: { id: true },
    });
    if (q.sub) leaves.push(...(await addQuestions(testId, q.sub, row.id)));
    else leaves.push({ id: row.id, q });
  }
  return leaves;
}

const total = (qs: Q[]): number => qs.reduce((s, q) => s + (q.sub ? total(q.sub) : q.points), 0);

/* ------------------------------------------------------------------------- */
/* Content                                                                    */
/* ------------------------------------------------------------------------- */

const T = (title: string) => `caps:mathematics:11:${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;

const MATHS_UNITS: Array<{ title: string; topic: string; lessons: Array<[string, string]> }> = [
  {
    title: "Exponents and surds", topic: T("Exponents and surds"),
    lessons: [
      ["Rational exponents", "We extend the exponent laws to fractions: $a^{\\frac{m}{n}} = \\sqrt[n]{a^m}$.\n\n**Example.** Simplify $8^{\\frac{2}{3}}$.\n\n$8^{\\frac{2}{3}} = (\\sqrt[3]{8})^2 = 2^2 = 4$.\n\n**Try it:** simplify $27^{\\frac{4}{3}}$ and $16^{-\\frac{3}{4}}$."],
      ["Simplifying surds", "Like surds can be added: $3\\sqrt{2} + 5\\sqrt{2} = 8\\sqrt{2}$.\n\nTo rationalise a denominator, multiply by the conjugate:\n\n$$\\frac{1}{\\sqrt{3} - 1} \\cdot \\frac{\\sqrt{3} + 1}{\\sqrt{3} + 1} = \\frac{\\sqrt{3} + 1}{2}$$"],
      ["Exponential equations", "Write both sides with the same base, then equate exponents.\n\n**Example.** $2^{x+1} = 32 \\Rightarrow 2^{x+1} = 2^5 \\Rightarrow x = 4$."],
    ],
  },
  {
    title: "Equations and inequalities", topic: T("Equations and inequalities"),
    lessons: [
      ["Completing the square", "Write $x^2 + bx + c$ as $(x + \\frac{b}{2})^2 - \\frac{b^2}{4} + c$.\n\nThis gives the turning point of a parabola and leads to the quadratic formula."],
      ["The quadratic formula", "For $ax^2 + bx + c = 0$:\n\n$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$\n\nThe **discriminant** $\\Delta = b^2 - 4ac$ tells us the nature of the roots."],
      ["Quadratic inequalities", "Solve $x^2 - x - 6 < 0$: factorise to $(x - 3)(x + 2) < 0$, then read off $-2 < x < 3$ from a sketch."],
    ],
  },
  {
    title: "Functions", topic: T("Functions"),
    lessons: [
      ["Parabolas in turning-point form", "For $y = a(x - p)^2 + q$, the turning point is $(p; q)$. If $a > 0$ the graph has a minimum; if $a < 0$, a maximum.\n\n**Sketch** $y = 2(x - 1)^2 - 8$: turning point $(1; -8)$, $x$-intercepts at $x = -1$ and $x = 3$."],
      ["Hyperbolas", "$y = \\frac{a}{x + p} + q$ has asymptotes $x = -p$ and $y = q$.\n\nThe axes of symmetry pass through the point where the asymptotes meet."],
      ["Exponential graphs", "$y = a \\cdot b^{x + p} + q$ has a horizontal asymptote $y = q$. When $b > 1$ the graph increases; when $0 < b < 1$ it decreases."],
    ],
  },
  {
    title: "Trigonometry", topic: T("Trigonometry"),
    lessons: [
      ["Reduction formulae", "$\\sin(180^\\circ - \\theta) = \\sin\\theta$, $\\cos(180^\\circ - \\theta) = -\\cos\\theta$.\n\nUse the CAST diagram to remember the signs in each quadrant."],
      ["The sine and cosine rules", "**Sine rule:** $\\frac{a}{\\sin A} = \\frac{b}{\\sin B}$.\n\n**Cosine rule:** $a^2 = b^2 + c^2 - 2bc\\cos A$.\n\n**Area rule:** $\\text{Area} = \\frac{1}{2}ab\\sin C$."],
    ],
  },
  {
    title: "Probability", topic: T("Probability"),
    lessons: [
      ["Dependent and independent events", "Events $A$ and $B$ are independent when $P(A \\text{ and } B) = P(A) \\times P(B)$."],
      ["Tree diagrams", "Multiply along the branches, add down the outcomes. Check the probabilities at each fork add up to 1."],
    ],
  },
];

const CODING_LESSONS: Array<[string, string]> = [
  ["Your first program", "Python runs your code from top to bottom.\n\n```python\nprint(\"Hello, Brightside!\")\nname = input(\"What's your name? \")\nprint(\"Welcome,\", name)\n```"],
  ["Variables and types", "A variable is a name for a value. Python works out the type for you:\n\n```python\nage = 16        # int\nheight = 1.72   # float\nname = \"Lerato\" # str\n```"],
  ["Making decisions", "```python\nmark = 72\nif mark >= 80:\n    print(\"Distinction\")\nelif mark >= 50:\n    print(\"Pass\")\nelse:\n    print(\"Try again\")\n```"],
  ["Loops", "A `for` loop repeats for each item:\n\n```python\nfor n in range(1, 6):\n    print(n * n)\n```\n\nA `while` loop repeats until its condition is false."],
  ["Functions", "```python\ndef area(width, height):\n    return width * height\n\nprint(area(3, 4))  # 12\n```"],
  ["Lists", "```python\nmarks = [64, 81, 77]\nmarks.append(90)\nprint(sum(marks) / len(marks))\n```"],
];

const ENGLISH_LESSONS: Array<[string, string]> = [
  ["What makes a strong thesis", "A thesis is one clear, arguable sentence. Compare:\n\n- *Weak:* Social media is a big part of life.\n- *Strong:* Social media helps teenagers find communities they can't find at school, but only when they choose who they follow."],
  ["Planning with PEEL paragraphs", "**P**oint, **E**vidence, **E**xplain, **L**ink. Each body paragraph proves one part of your thesis."],
  ["Introductions and conclusions", "Open with a hook, give context, end with your thesis. Conclude by answering *so what?* rather than repeating yourself."],
  ["Editing your own work", "Read it aloud. Cut every word that doesn't earn its place. Check one thing at a time: argument, then paragraphs, then sentences, then spelling."],
];

const MUSIC_LESSONS: Array<[string, string]> = [
  ["Note values and rests", "A semibreve lasts four crotchet beats; a minim two; a crotchet one; a quaver half a beat. Each has a matching rest."],
  ["Time signatures", "The top number tells you how many beats in a bar; the bottom number, which note gets the beat. $\\frac{3}{4}$ is three crotchet beats."],
  ["Major scales", "Every major scale follows the pattern tone, tone, semitone, tone, tone, tone, semitone. G major has one sharp: F♯."],
  ["Intervals", "Count the letter names from the lower note to the upper one, including both. C to G is a 5th."],
];

/* ------------------------------------------------------------------------- */
/* Seed                                                                        */
/* ------------------------------------------------------------------------- */

async function seed(password: string) {
  const ctx: Ctx = { hash: await bcrypt.hash(password, 10), accounts: [] };

  /* People ---------------------------------------------------------------- */
  const P = {
    owner: await person(ctx, "owner", "Thabo Nkosi", "TUTOR", "Owner of Brightside Tutoring"),
    admin: await person(ctx, "admin", "Lindiwe Khumalo", "TUTOR", "Admin"),
    pieter: await person(ctx, "tutor.maths", "Pieter van der Merwe", "TUTOR", "Tutor: Mathematics, Coding"),
    naledi: await person(ctx, "tutor.english", "Naledi Mahlangu", "TUTOR", "Tutor: English, Music"),
    ayanda: await person(ctx, "assistant", "Ayanda Zulu", "TUTOR", "Assistant tutor on Mathematics"),
    refilwe: await person(ctx, "support", "Refilwe Molefe", "TUTOR", "Support staff (both branches): read-only courses, enquiries"),
    lerato: await person(ctx, "student", "Lerato Dlamini", "STUDENT", "Student (main demo student): Maths, Coding, English"),
    kabelo: await person(ctx, "student.kabelo", "Kabelo Dlamini", "STUDENT", "Student: Coding, Music (Lerato's brother)"),
    amara: await person(ctx, "student.amara", "Amara Okafor", "STUDENT", "Student: Maths, English"),
    jordan: await person(ctx, "student.jordan", "Jordan Smith", "STUDENT", "Student: Maths, Coding"),
    zanele: await person(ctx, "student.zanele", "Zanele Mthembu", "STUDENT", "Student who is falling behind: Maths, English"),
    ethan: await person(ctx, "student.ethan", "Ethan Naidoo", "STUDENT", "Student with extra time: Maths, Coding"),
    priya: await person(ctx, "student.priya", "Priya Govender", "STUDENT", "Student: Maths, English, Music"),
    mpho: await person(ctx, "student.mpho", "Mpho Sithole", "STUDENT", "Adult student who pays their own fees: Coding, Music"),
    sipho: await person(ctx, "parent", "Sipho Dlamini", "PARENT", "Parent of Lerato and Kabelo"),
    grace: await person(ctx, "parent.grace", "Grace Okafor", "PARENT", "Parent of Amara"),
    newFamily: await person(ctx, "parent.new", "Busisiwe Ndaba", "PARENT", "Parent asking to join a listed course"),
    newChild: await person(ctx, "student.new", "Sibusiso Ndaba", "STUDENT", "Child of the joining parent (not enrolled yet)"),
  };

  /* Organisation ------------------------------------------------------------ */
  const ws = await prisma.workspace.create({
    data: {
      slug: "demo-brightside", name: "Brightside Tutoring", kind: "ORGANISATION", billingState: "ACTIVE", trialEndsAt: at(-60),
      accentColor: "#0f766e", senderName: "Brightside Tutoring", supportEmail: `demo.owner${DOMAIN}`,
      welcomeText: "Welcome to Brightside. Your lessons, tests and marks are all here.", enquiryFormOn: true,
      createdAt: at(-120),
    },
  });
  const W = ws.id;
  const rosebank = await prisma.branch.create({ data: { workspaceId: W, name: "Rosebank", rollout: "LIVE", rolloutAt: at(-100) } });
  const pretoria = await prisma.branch.create({ data: { workspaceId: W, name: "Pretoria East", rollout: "PILOT", rolloutAt: at(-20) } });
  const stemTeam = await prisma.team.create({ data: { workspaceId: W, name: "Maths and Coding", branchId: rosebank.id } });
  const artsTeam = await prisma.team.create({ data: { workspaceId: W, name: "Languages and Music", branchId: pretoria.id } });

  const member = (userId: string, role: "OWNER" | "ADMIN" | "TUTOR", extra: { presetRole?: string; branchIds?: string[] } = {}) =>
    prisma.membership.create({ data: { workspaceId: W, userId, role, joinedAt: at(-110), ...extra }, select: { id: true } });
  const M = {
    owner: await member(P.owner.id, "OWNER"),
    admin: await member(P.admin.id, "ADMIN"),
    pieter: await member(P.pieter.id, "TUTOR"),
    naledi: await member(P.naledi.id, "TUTOR"),
    ayanda: await member(P.ayanda.id, "TUTOR", { presetRole: "ASSISTANT_TUTOR" }),
    refilwe: await member(P.refilwe.id, "ADMIN", { presetRole: "SUPPORT", branchIds: [rosebank.id, pretoria.id] }),
  };
  await prisma.teamMember.createMany({ data: [
    { teamId: stemTeam.id, membershipId: M.pieter.id, isLead: true },
    { teamId: stemTeam.id, membershipId: M.ayanda.id },
    { teamId: artsTeam.id, membershipId: M.naledi.id, isLead: true },
  ] });
  for (const u of [P.owner, P.admin, P.pieter, P.naledi, P.ayanda, P.refilwe]) {
    await prisma.tutor.create({ data: { fullName: u.name, email: u.email, userId: u.id } });
  }
  // A custom role, to show the roles page.
  await prisma.workspaceRole.create({
    data: { workspaceId: W, name: "Front desk", basedOn: "SUPPORT", baseRole: "ADMIN", scope: "WORKSPACE", createdById: P.owner.id, permissions: ["learners.invite", "guardians.link", "messages.direct", "enquiries.manage", "fees.markOffsite"] },
  });
  // A staff invite waiting to be accepted.
  await prisma.invite.create({
    data: { workspaceId: W, kind: "STAFF", email: `demo.invited.tutor${DOMAIN}`, tokenHash: `demo-${randomBytes(16).toString("hex")}`, role: "TUTOR", displayName: "Kiara Pillay", invitedById: P.owner.id, expiresAt: at(6), teamIds: [stemTeam.id] },
  });

  /* Billing: Pro, paid this period ------------------------------------------ */
  const periodStart = at(-12);
  const periodEnd = new Date(periodStart.getTime() + 30 * DAY);
  await prisma.subscription.create({
    data: {
      workspaceId: W, billingEmail: P.owner.email, status: "AUTHORISED", legalName: "Brightside Tutoring (Pty) Ltd",
      currentPeriodStart: periodStart, currentPeriodEnd: periodEnd, renewsAt: periodEnd, lastPaidAt: periodStart, deleteAfter: new Date(periodStart.getTime() + 61 * DAY),
    },
  });

  /* Students and parents ---------------------------------------------------- */
  const S: Record<string, { userId: string; studentId: string; learnerId: string; name: string }> = {};
  for (const [key, u, adult] of [
    ["lerato", P.lerato, false], ["kabelo", P.kabelo, false], ["amara", P.amara, false], ["jordan", P.jordan, false],
    ["zanele", P.zanele, false], ["ethan", P.ethan, false], ["priya", P.priya, false], ["mpho", P.mpho, true],
  ] as const) {
    const s = await prisma.student.create({ data: { fullName: u.name, email: u.email, userId: u.id } });
    const l = await prisma.learner.create({
      data: { workspaceId: W, userId: u.id, isMinor: !adult, paymentVisible: adult, consentAttestedAt: adult ? null : at(-100), consentAttestedBy: adult ? null : P.admin.id, createdAt: at(-100) },
      select: { id: true },
    });
    S[key] = { userId: u.id, studentId: s.id, learnerId: l.id, name: u.name };
  }
  await prisma.student.create({ data: { fullName: P.newChild.name, email: P.newChild.email, userId: P.newChild.id } });
  await prisma.guardianship.createMany({ data: [
    { guardianUserId: P.sipho.id, studentUserId: P.lerato.id, status: "ACTIVE", consentAt: at(-100), consentVersion: "1" },
    { guardianUserId: P.sipho.id, studentUserId: P.kabelo.id, status: "ACTIVE", consentAt: at(-100), consentVersion: "1" },
    { guardianUserId: P.grace.id, studentUserId: P.amara.id, status: "ACTIVE", consentAt: at(-90), consentVersion: "1" },
    { guardianUserId: P.newFamily.id, studentUserId: P.newChild.id, status: "ACTIVE", consentAt: at(-2), consentVersion: "1" },
  ] });

  /* Courses ----------------------------------------------------------------- */
  const premium = Object.values(SERVICES).filter((s) => s.kind === "premium" && s.status === "v1").map((s) => s.key);
  const known = (await prisma.service.findMany({ where: { key: { in: premium } }, select: { key: true } })).map((k) => k.key);

  async function course(spec: {
    name: string; description: string; image: string; team: string; owner: string; staff: Array<[string, "LEAD" | "ASSISTANT"]>;
    learners: string[]; curriculum?: "CAPS"; subject?: string; grade?: number; labelScheme?: string[];
  }) {
    const c = await prisma.course.create({
      data: {
        name: spec.name, description: spec.description, imageUrl: spec.image, workspaceId: W, teamId: spec.team, ownerMembershipId: spec.owner,
        curriculum: spec.curriculum ?? null, subject: spec.subject ?? null, gradeLevel: spec.grade ?? null, lessonLabelScheme: spec.labelScheme ?? [], createdAt: at(-100),
        staff: { create: spec.staff.map(([membershipId, role]) => ({ membershipId, role })) },
        enrollments: { create: spec.learners.map((k) => ({ workspaceId: W, learnerId: S[k].learnerId, status: "ACTIVE" as const, startedAt: at(-95) })) },
      },
    });
    await prisma.courseService.createMany({ data: known.map((serviceKey) => ({ workspaceId: W, courseId: c.id, serviceKey, enabled: true, changedByUserId: P.owner.id })) });
    return c;
  }

  const maths = await course({
    name: "Grade 11 Mathematics", description: "The full CAPS Grade 11 syllabus, with weekly classes, practice and exam preparation.", image: "/covers/grid.svg",
    team: stemTeam.id, owner: M.pieter.id, staff: [[M.pieter.id, "LEAD"], [M.ayanda.id, "ASSISTANT"]],
    learners: ["lerato", "amara", "jordan", "zanele", "ethan", "priya"], curriculum: "CAPS", subject: "mathematics", grade: 11,
  });
  const coding = await course({
    name: "Coding with Python", description: "From your first program to functions and lists, one small project at a time.", image: "/covers/orbit.svg",
    team: stemTeam.id, owner: M.pieter.id, staff: [[M.pieter.id, "LEAD"]], learners: ["lerato", "kabelo", "jordan", "ethan", "mpho"],
  });
  const english = await course({
    name: "English: Essay Writing", description: "Plan, write and edit argumentative essays, with feedback on every draft.", image: "/covers/waves.svg",
    team: artsTeam.id, owner: M.naledi.id, staff: [[M.naledi.id, "LEAD"]], learners: ["lerato", "amara", "zanele", "priya"],
  });
  const music = await course({
    name: "Music Theory Grade 3", description: "One-to-one lessons you book when it suits you, paid in packs of four.", image: "/covers/arcs.svg",
    team: artsTeam.id, owner: M.naledi.id, staff: [[M.naledi.id, "LEAD"]], learners: ["kabelo", "priya", "mpho"],
  });
  // Coding is listed, so families can ask to join.
  await prisma.courseListing.create({ data: { courseId: coding.id, workspaceId: W, listedById: P.owner.id, listedAt: at(-30) } });

  /* Lessons ----------------------------------------------------------------- */
  async function lessons(courseId: string, groups: Array<{ title: string; topics?: string[]; items: Array<[string, string]> }>) {
    const out: Array<{ id: string; title: string }> = [];
    for (const [g, group] of groups.entries()) {
      const parent = await prisma.lesson.create({ data: { title: group.title, order: g, courseId, type: "NONE", topics: group.topics ?? [], createdAt: at(-95 + g * 7) } });
      for (const [i, [title, description]] of group.items.entries()) {
        out.push(await prisma.lesson.create({
          data: { title, description, order: i, courseId, parentId: parent.id, duration: 30 + 15 * (i % 2), topics: group.topics ?? [], createdAt: at(-94 + g * 7 + i) },
          select: { id: true, title: true },
        }));
      }
    }
    return out;
  }
  const mathsLessons = await lessons(maths.id, MATHS_UNITS.map((u) => ({ title: u.title, topics: [u.topic], items: u.lessons })));
  const codingLessons = await lessons(coding.id, [
    { title: "Getting started", items: CODING_LESSONS.slice(0, 3) },
    { title: "Building blocks", items: CODING_LESSONS.slice(3) },
  ]);
  const englishLessons = await lessons(english.id, [{ title: "The essay", items: ENGLISH_LESSONS }]);
  const musicLessons = await lessons(music.id, [{ title: "Rhythm", items: MUSIC_LESSONS.slice(0, 2) }, { title: "Pitch", items: MUSIC_LESSONS.slice(2) }]);

  // Progress: most students are part-way; Zanele is behind.
  const progress: Array<[string, Array<{ id: string }>, number]> = [
    ["lerato", mathsLessons, 10], ["amara", mathsLessons, 9], ["jordan", mathsLessons, 7], ["zanele", mathsLessons, 3], ["ethan", mathsLessons, 8], ["priya", mathsLessons, 11],
    ["lerato", codingLessons, 5], ["kabelo", codingLessons, 6], ["jordan", codingLessons, 4], ["ethan", codingLessons, 3], ["mpho", codingLessons, 6],
    ["lerato", englishLessons, 3], ["amara", englishLessons, 4], ["zanele", englishLessons, 1], ["priya", englishLessons, 3],
    ["kabelo", musicLessons, 2], ["priya", musicLessons, 3], ["mpho", musicLessons, 1],
  ];
  for (const [k, list, n] of progress) {
    await prisma.lessonCompletion.createMany({ data: list.slice(0, n).map((l, i) => ({ studentId: S[k].studentId, lessonId: l.id, completedAt: at(-90 + i * 7) })) });
  }

  /* Tests ------------------------------------------------------------------- */
  type Answer = (leaf: Leaf, k: string) => { value: unknown; score: number; feedback?: string };
  async function test(spec: {
    courseId: string; title: string; description: string; questions: Q[]; due: number; created: number; timeLimit?: number; weight?: number;
    released?: boolean; aiMarking?: boolean; isActive?: boolean; instructions?: string;
    takers?: Array<{ k: string; answer: Answer; status: "GRADED" | "SUBMITTED" | "IN_PROGRESS"; daysAgo: number; feedback?: string }>;
  }) {
    const t = await prisma.test.create({
      data: {
        title: spec.title, description: spec.description, courseId: spec.courseId, dueDate: at(spec.due, 20), createdAt: at(spec.created), timeLimit: spec.timeLimit ?? null,
        totalPoints: total(spec.questions), releaseAutoMarksToStudent: spec.released ?? true, aiMarking: spec.aiMarking ?? false, weight: spec.weight ?? null,
        isActive: spec.isActive ?? true, preTestInstructions: spec.instructions ?? null,
      },
    });
    const leaves = await addQuestions(t.id, spec.questions);
    const subs: Array<{ k: string; id: string; score: number }> = [];
    for (const taker of spec.takers ?? []) {
      const answers: Record<string, unknown> = {};
      const marks: Array<{ leaf: Leaf; score: number; feedback?: string }> = [];
      for (const leaf of leaves) {
        const a = taker.answer(leaf, taker.k);
        answers[leaf.id] = a.value;
        marks.push({ leaf, score: a.score, feedback: a.feedback });
      }
      const score = marks.reduce((s, m) => s + m.score, 0);
      const started = at(-taker.daysAgo, 15, 10);
      const sub = await prisma.testSubmission.create({
        data: {
          testId: t.id, studentId: S[taker.k].studentId, startedAt: started, answers: answers as never,
          submittedAt: taker.status === "IN_PROGRESS" ? null : new Date(started.getTime() + Math.min(spec.timeLimit ?? 40, 40) * 60_000 * 0.8),
          score: taker.status === "IN_PROGRESS" ? null : score, status: taker.status, feedback: taker.feedback ?? null,
        },
      });
      if (taker.status === "GRADED") {
        for (const m of marks) {
          if (["ESSAY", "SHORT_ANSWER", "FILE_UPLOAD", "CODE"].includes(m.leaf.q.type)) {
            await prisma.questionGrade.create({ data: { questionId: m.leaf.id, testSubmissionId: sub.id, score: m.score, outOf: m.leaf.q.points, feedback: m.feedback ?? null } });
          }
        }
        await prisma.grade.create({ data: { studentId: S[taker.k].studentId, courseId: spec.courseId, type: "TEST", title: spec.title, outOf: t.totalPoints, score, testSubmissionId: sub.id, createdAt: at(-taker.daysAgo + 2), updatedAt: at(-taker.daysAgo + 2) } });
      }
      subs.push({ k: taker.k, id: sub.id, score });
    }
    return { test: t, leaves, subs };
  }

  /** Right answers, with each student getting a share of the questions wrong. */
  const ability: Record<string, number> = { lerato: 0.85, amara: 0.75, jordan: 0.6, zanele: 0.35, ethan: 0.7, priya: 0.92, kabelo: 0.8, mpho: 0.65 };
  const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const autoAnswer = (topicBias: Record<string, number> = {}): Answer => (leaf, k) => {
    const q = leaf.q;
    const bias = (q.topics ?? []).reduce((b, t) => b + (topicBias[`${k}:${t}`] ?? 0), 0);
    const right = (hash(leaf.id + k) % 100) / 100 < ability[k] + bias;
    const wrong = q.options?.find((o) => o !== q.answer) ?? "0";
    switch (q.type) {
      case "MULTIPLE_CHOICE": return { value: right ? q.answer : wrong, score: right ? q.points : 0 };
      case "TRUE_FALSE": return { value: right ? q.answer : q.answer === "true" ? "false" : "true", score: right ? q.points : 0 };
      case "MULTI_SELECT": return { value: right ? q.answer : [(q.answer as string[])[0]], score: right ? q.points : 0 };
      case "NUMERIC": case "SHORT_ANSWER": case "MATH_EXPRESSION": return { value: right ? q.answer : "7", score: right ? q.points : 0 };
      case "FILL_IN_THE_BLANK": return { value: right ? q.answer : ["?"], score: right ? q.points : 0 };
      case "MATCHING": return { value: right ? q.matchPairs : [], score: right ? q.points : 0 };
      default: {
        const share = Math.min(1, Math.max(0.2, ability[k] + bias));
        return { value: written[q.type] ?? "See my working.", score: Math.round(q.points * share), feedback: share > 0.75 ? "Clear and well argued." : "Good start: show every step of your working." };
      }
    }
  };
  const written: Record<string, string> = {
    ESSAY: "I think the statement is true because the gradient shows how fast the value changes, and so the turning point is where the gradient is zero.",
    CODE: "def average(marks):\n    return sum(marks) / len(marks)",
  };

  // Maths: a marked functions test (with Zanele and Jordan weak on functions), an algebra test, an open trig test.
  const weakFunctions = { [`zanele:${T("Functions")}`]: -0.2, [`jordan:${T("Functions")}`]: -0.3, [`ethan:${T("Trigonometry")}`]: -0.3 };
  const mathsTakers = (status: "GRADED" | "SUBMITTED", daysAgo: number, ks = ["lerato", "amara", "jordan", "zanele", "ethan", "priya"]) =>
    ks.map((k) => ({ k, status, daysAgo, answer: autoAnswer(weakFunctions) }));
  await test({
    courseId: maths.id, title: "Algebra and exponents test", description: "Exponents, surds and quadratic equations. Show your working for the written questions.", due: -40, created: -50, timeLimit: 45, weight: 20,
    questions: [
      { type: "MULTIPLE_CHOICE", question: "Simplify $8^{\\frac{2}{3}}$.", points: 2, options: ["2", "4", "16", "$\\frac{16}{3}$"], answer: "4", topics: [T("Exponents and surds")] },
      { type: "NUMERIC", question: "Solve for $x$: $2^{x+1} = 32$.", points: 2, answer: "4", topics: [T("Exponents and surds")] },
      { type: "MULTIPLE_CHOICE", question: "Which is $\\frac{1}{\\sqrt{3} - 1}$ with a rational denominator?", points: 2, options: ["$\\frac{\\sqrt{3} + 1}{2}$", "$\\sqrt{3} + 1$", "$\\frac{\\sqrt{3} - 1}{2}$"], answer: "$\\frac{\\sqrt{3} + 1}{2}$", topics: [T("Exponents and surds")] },
      { type: "MULTI_SELECT", question: "Which are roots of $x^2 - x - 6 = 0$?", points: 3, options: ["$-3$", "$-2$", "$2$", "$3$"], answer: ["$-2$", "$3$"], topics: [T("Equations and inequalities")] },
      { type: "TRUE_FALSE", question: "If $\\Delta < 0$, the equation has two equal real roots.", points: 1, answer: "false", topics: [T("Equations and inequalities")] },
      { type: "ESSAY", question: "Solve $x^2 - x - 6 < 0$ and explain each step.", points: 5, topics: [T("Equations and inequalities")] },
    ],
    takers: mathsTakers("GRADED", 41),
  });
  const functions = await test({
    courseId: maths.id, title: "Functions test", description: "Parabolas, hyperbolas and exponential graphs.", due: -12, created: -20, timeLimit: 60, weight: 30,
    questions: [
      { type: "MULTIPLE_CHOICE", question: "What is the turning point of $y = 2(x - 1)^2 - 8$?", points: 2, options: ["$(1; -8)$", "$(-1; 8)$", "$(1; 8)$", "$(-1; -8)$"], answer: "$(1; -8)$", topics: [T("Functions")] },
      { type: "NUMERIC", question: "Give the positive $x$-intercept of $y = 2(x - 1)^2 - 8$.", points: 2, answer: "3", topics: [T("Functions")] },
      { type: "MULTIPLE_CHOICE", question: "The horizontal asymptote of $y = \\frac{3}{x - 2} + 1$ is:", points: 2, options: ["$y = 1$", "$y = 2$", "$x = 2$", "$y = 3$"], answer: "$y = 1$", topics: [T("Functions")] },
      { type: "TRUE_FALSE", question: "$y = 3 \\cdot (\\frac{1}{2})^x$ is an increasing function.", points: 1, answer: "false", topics: [T("Functions")] },
      {
        type: "NONE", question: "The graph of $f(x) = -x^2 + 4$ and $g(x) = x + 2$ are drawn on the same axes.", points: 0, topics: [T("Functions")],
        sub: [
          { type: "NUMERIC", question: "Find the $y$-intercept of $f$.", points: 1, answer: "4", topics: [T("Functions")] },
          { type: "ESSAY", question: "Find the points where $f$ and $g$ meet. Show your working.", points: 5, topics: [T("Functions")] },
        ],
      },
    ],
    takers: mathsTakers("GRADED", 13),
  });
  await test({
    courseId: maths.id, title: "Trigonometry test", description: "Reduction formulae, and the sine, cosine and area rules. Calculators allowed.", due: 6, created: -3, timeLimit: 50, weight: 25,
    instructions: "You have 50 minutes. Answer every question. Round to two decimal places.",
    questions: [
      { type: "MULTIPLE_CHOICE", question: "$\\sin(180^\\circ - \\theta)$ equals:", points: 2, options: ["$\\sin\\theta$", "$-\\sin\\theta$", "$\\cos\\theta$"], answer: "$\\sin\\theta$", topics: [T("Trigonometry")] },
      { type: "NUMERIC", question: "In $\\triangle ABC$, $a = 7$, $b = 5$ and $C = 60^\\circ$. Find $c$.", points: 3, answer: "6.24 ± 0.01", topics: [T("Trigonometry")] },
      { type: "ESSAY", question: "Prove that $\\frac{\\sin(180^\\circ + x)\\cos(90^\\circ - x)}{\\sin^2 x} = -1$.", points: 5, topics: [T("Trigonometry")] },
    ],
    takers: [
      { k: "priya", status: "SUBMITTED", daysAgo: 1, answer: autoAnswer() },
      { k: "lerato", status: "IN_PROGRESS", daysAgo: 0, answer: autoAnswer() },
    ],
  });
  // Ethan gets 25% extra time on Maths.
  await prisma.timeAccommodation.create({ data: { courseId: maths.id, studentId: S.ethan.studentId, extraTimePercent: 25, updatedByUserId: P.pieter.id } });

  // Coding.
  await test({
    courseId: coding.id, title: "Python basics quiz", description: "Variables, decisions and loops.", due: -20, created: -28, timeLimit: 30, weight: 30,
    questions: [
      { type: "MULTIPLE_CHOICE", question: "What does `print(3 * \"ab\")` show?", points: 2, options: ["ababab", "ab3", "9", "An error"], answer: "ababab" },
      { type: "TRUE_FALSE", question: "`range(5)` includes the number 5.", points: 1, answer: "false" },
      { type: "MATCHING", question: "Match each value to its type.", points: 3, matchPairs: [{ left: "42", right: "int" }, { left: "3.14", right: "float" }, { left: "\"hi\"", right: "str" }] },
      { type: "CODE", question: "Write a function `average(marks)` that returns the mean of a list of numbers.", points: 4, language: "python" },
    ],
    takers: ["lerato", "kabelo", "jordan", "ethan", "mpho"].map((k) => ({ k, status: "GRADED" as const, daysAgo: 21, answer: autoAnswer() })),
  });

  // English, with AI-suggested marks waiting for the tutor.
  const essayQ: Q[] = [{ type: "ESSAY", question: "Write a 400-word argumentative essay: *Should cellphones be allowed in classrooms?* Take a clear position.", points: 20 }];
  const essayTest = await test({
    courseId: english.id, title: "Argumentative essay", description: "Timed essay. Plan for five minutes before you write.", due: -2, created: -10, timeLimit: 60, weight: 40, aiMarking: true, released: false,
    questions: essayQ,
    takers: [
      { k: "lerato", status: "SUBMITTED", daysAgo: 3, answer: () => ({ value: "Cellphones should be allowed in classrooms, but only when the teacher sets the task. Used well, a phone is a dictionary, a calculator and a library...", score: 0 }) },
      { k: "amara", status: "SUBMITTED", daysAgo: 3, answer: () => ({ value: "Phones distract learners more than they help. Research on attention shows that even a phone face-down on the desk...", score: 0 }) },
      { k: "priya", status: "GRADED", daysAgo: 4, feedback: "A confident, well-structured argument.", answer: () => ({ value: "Banning phones treats a symptom, not the cause...", score: 17, feedback: "Excellent thesis and counter-argument." }) },
    ],
  });
  for (const [i, sub] of essayTest.subs.filter((s) => s.k !== "priya").entries()) {
    await prisma.aiMarkSuggestion.create({
      data: {
        testSubmissionId: sub.id, questionId: essayTest.leaves[0].id, workspaceId: W, requestId: `demo-ai-${sub.id}`, status: "DONE", attempts: 1, model: "demo", promptVersion: "demo",
        outOf: 20, totalAwarded: i === 0 ? 15 : 12, confidence: i === 0 ? "HIGH" : "MEDIUM", requestedByUserId: P.naledi.id,
        criteria: [
          { id: "thesis", label: "Clear thesis", awarded: i === 0 ? 4 : 3, max: 5 },
          { id: "evidence", label: "Evidence and examples", awarded: i === 0 ? 4 : 3, max: 5 },
          { id: "structure", label: "Paragraph structure", awarded: i === 0 ? 4 : 3, max: 5 },
          { id: "language", label: "Language and style", awarded: 3, max: 5 },
        ] as never,
        feedbackToStudent: i === 0 ? "A clear position with a strong opening. Add a counter-argument and answer it." : "Your point is clear, but support it with an example in each paragraph.",
      },
    });
  }

  /* Assignments ------------------------------------------------------------- */
  async function assignment(spec: { courseId: string; title: string; description: string; due: number; points: number; weight?: number; entries: Array<{ k: string; days: number; mark?: number; feedback?: string; late?: boolean }> }) {
    const a = await prisma.submission.create({
      data: { title: spec.title, courseId: spec.courseId, dueDate: at(spec.due, 20), createdAt: at(spec.due - 10), fileType: "pdf", description: spec.description, totalPoints: spec.points, weight: spec.weight ?? null, maxAttempts: 2 },
    });
    for (const e of spec.entries) {
      const entry = await prisma.submissionEntry.create({
        data: { studentId: S[e.k].studentId, submissionId: a.id, submittedAt: at(spec.due - e.days, 18), attemptNumber: 1, status: e.mark !== undefined ? "GRADED" : e.late ? "LATE" : "SUBMITTED", feedback: e.feedback ?? "", fileUrl: [] },
      });
      if (e.mark !== undefined) {
        await prisma.grade.create({ data: { studentId: S[e.k].studentId, courseId: spec.courseId, type: "SUBMISSION", title: spec.title, outOf: spec.points, score: e.mark, submissionEntryId: entry.id, createdAt: at(spec.due + 3), updatedAt: at(spec.due + 3) } });
      }
    }
    return a;
  }
  await assignment({
    courseId: maths.id, title: "Number patterns investigation", description: "Investigate the pattern of squares in a growing staircase and write up a general rule.", due: -25, points: 30, weight: 25,
    entries: [
      { k: "lerato", days: 1, mark: 25, feedback: "Lovely general rule; prove it next time." }, { k: "amara", days: 2, mark: 22, feedback: "Good. Check term 6." },
      { k: "jordan", days: 0, mark: 17, feedback: "You found the pattern; write the rule in algebra." }, { k: "ethan", days: 1, mark: 21 }, { k: "priya", days: 3, mark: 28, feedback: "Excellent." },
    ],
  });
  await assignment({
    courseId: maths.id, title: "Probability project", description: "Run a dice experiment 60 times and compare the results with theory.", due: 4, points: 20,
    entries: [{ k: "priya", days: 2 }, { k: "lerato", days: 1 }],
  });
  await assignment({
    courseId: coding.id, title: "Mini project: number guessing game", description: "Write a game that picks a number from 1 to 100 and gives hints until it's guessed.", due: -6, points: 25, weight: 40,
    entries: [
      { k: "lerato", days: 1, mark: 22, feedback: "Works well. Count the guesses too." }, { k: "kabelo", days: 2, mark: 24, feedback: "Great use of a while loop." },
      { k: "mpho", days: 0, mark: 19 }, { k: "jordan", days: -1, late: true }, { k: "ethan", days: 1 },
    ],
  });
  // Open this week with nothing handed in yet, so they count as "Due".
  await assignment({ courseId: coding.id, title: "Lists challenge", description: "Write a program that keeps a list of marks and prints the highest, lowest and average.", due: 3, points: 15, entries: [] });
  await assignment({ courseId: english.id, title: "Final essay draft", description: "Hand in your full draft for feedback before the final version.", due: 5, points: 20, entries: [] });
  await assignment({
    courseId: english.id, title: "Essay plan", description: "Hand in your PEEL plan for the argumentative essay.", due: -14, points: 10, weight: 20,
    entries: [{ k: "lerato", days: 1, mark: 8 }, { k: "amara", days: 2, mark: 9 }, { k: "priya", days: 1, mark: 10 }],
  });

  /* Timetable and attendance ------------------------------------------------- */
  // Weekly classes that started eight weeks ago, at 16:00 on the same weekday as then.
  async function weekly(courseId: string, title: string, firstDaysAgo: number, hour: number, link: string, attendees: string[], absentees: Record<string, number[]> = {}) {
    const first = at(-firstDaysAgo, hour);
    const e = await prisma.courseEvent.create({
      data: { title, description: "Weekly class. Bring your notes and questions.", type: "LECTURE", date: first, duration: 60, courseId, link, repeatFrequency: "WEEKLY", repeatInterval: 1, createdAt: at(-firstDaysAgo - 5) },
    });
    const weeksSoFar = Math.floor(firstDaysAgo / 7);
    for (let w = 0; w <= weeksSoFar; w++) {
      const occ = new Date(first.getTime() + w * 7 * DAY);
      if (occ > NOW) break;
      await prisma.sessionAttendance.createMany({
        data: attendees.map((k, i) => {
          const absent = (absentees[k] ?? []).includes(w);
          return { eventId: e.id, occurrenceStart: occ, learnerId: S[k].learnerId, status: absent ? "ABSENT" as const : (w + i) % 9 === 4 ? "LATE" as const : "PRESENT" as const, markedByUserId: P.pieter.id, markedAt: new Date(occ.getTime() + 65 * 60_000) };
        }),
      });
    }
    return e;
  }
  const mathsClass = await weekly(maths.id, "Maths class", 54, 16, "https://meet.example.test/brightside-maths", ["lerato", "amara", "jordan", "zanele", "ethan", "priya"], { zanele: [5, 6, 7], jordan: [6] });
  const codingClass = await weekly(coding.id, "Coding lab", 52, 17, "https://meet.example.test/brightside-coding", ["lerato", "kabelo", "jordan", "ethan", "mpho"], { jordan: [7] });
  const englishClass = await weekly(english.id, "Essay workshop", 51, 15, "https://meet.example.test/brightside-english", ["lerato", "amara", "zanele", "priya"], { zanele: [6, 7] });
  // A cancelled class (public holiday) and a one-off exam.
  await prisma.courseEventException.create({ data: { eventId: mathsClass.id, occurrenceStart: new Date(mathsClass.date.getTime() + 8 * 7 * DAY), cancelled: true, createdByUserId: P.pieter.id } });
  await prisma.courseEvent.create({ data: { title: "November exam: Paper 1", description: "Algebra, functions and number patterns. 3 hours.", type: "EXAM", date: at(12, 9), duration: 180, courseId: maths.id, location: "Rosebank centre, Room 2" } });
  await prisma.courseEvent.create({ data: { title: "Parents' evening", description: "Meet the tutors and see your child's progress.", type: "MEETING", date: at(9, 18), duration: 90, courseId: maths.id, location: "Rosebank centre" } });

  /* Gradebook and term report ------------------------------------------------- */
  const term = await prisma.reportTerm.create({ data: { workspaceId: W, title: "Term 4 2026", startsOn: dateOnly(at(-70)), endsOn: dateOnly(at(10)), releasedAt: at(-1), createdByUserId: P.owner.id } });
  const reportComments: Array<[string, string, string]> = [
    ["lerato", maths.id, "Lerato works steadily and asks good questions. Her functions work is strong; keep practising trig proofs."],
    ["lerato", coding.id, "A careful programmer whose projects always run. Next step: write functions before the main program."],
    ["lerato", english.id, "Lerato's arguments are clear. She should add a counter-argument to every essay."],
    ["amara", maths.id, "Amara is reliable and accurate. Show all working in long questions."],
    ["zanele", maths.id, "Zanele has missed several classes this term. Practice on functions will help close the gap."],
  ];
  for (const [k, courseId, text] of reportComments) {
    await prisma.reportCourseComment.create({ data: { termId: term.id, learnerId: S[k].learnerId, courseId, text, authorUserId: courseId === english.id ? P.naledi.id : P.pieter.id } });
  }
  await prisma.reportOverallComment.create({ data: { termId: term.id, learnerId: S.lerato.learnerId, text: "A strong term. Lerato is a pleasure to teach and has grown in confidence.", authorUserId: P.owner.id } });

  /* Question bank and practice ------------------------------------------------ */
  const bank: Q[] = [
    { type: "MULTIPLE_CHOICE", question: "The axis of symmetry of $y = (x + 3)^2 - 1$ is:", points: 1, options: ["$x = -3$", "$x = 3$", "$y = -1$"], answer: "$x = -3$", topics: [T("Functions")] },
    { type: "NUMERIC", question: "Find the $y$-intercept of $y = 2^x + 3$.", points: 1, answer: "4", topics: [T("Functions")] },
    { type: "MULTIPLE_CHOICE", question: "For $y = \\frac{2}{x + 1} - 3$, the vertical asymptote is:", points: 1, options: ["$x = -1$", "$x = 1$", "$y = -3$"], answer: "$x = -1$", topics: [T("Functions")] },
    { type: "TRUE_FALSE", question: "A parabola with $a < 0$ has a maximum turning point.", points: 1, answer: "true", topics: [T("Functions")] },
    { type: "NUMERIC", question: "The turning point of $y = x^2 - 6x + 5$ has $x =$ ?", points: 1, answer: "3", topics: [T("Functions")] },
    { type: "NUMERIC", question: "Simplify $27^{\\frac{2}{3}}$.", points: 1, answer: "9", topics: [T("Exponents and surds")] },
    { type: "MULTIPLE_CHOICE", question: "$\\sqrt{50} - \\sqrt{8}$ equals:", points: 1, options: ["$3\\sqrt{2}$", "$\\sqrt{42}$", "$7\\sqrt{2}$"], answer: "$3\\sqrt{2}$", topics: [T("Exponents and surds")] },
    { type: "NUMERIC", question: "Solve $x^2 - 5x + 6 = 0$ for the larger root.", points: 1, answer: "3", topics: [T("Equations and inequalities")] },
    { type: "TRUE_FALSE", question: "$\\cos(180^\\circ + \\theta) = -\\cos\\theta$.", points: 1, answer: "true", topics: [T("Trigonometry")] },
    { type: "MULTIPLE_CHOICE", question: "Which rule finds a side when you know two sides and the angle between them?", points: 1, options: ["The cosine rule", "The sine rule", "The area rule"], answer: "The cosine rule", topics: [T("Trigonometry")] },
    { type: "NUMERIC", question: "A fair die is rolled twice. Give $P(\\text{two sixes})$ as a decimal to 3 places.", points: 1, answer: "0.028 ± 0.001", topics: [T("Probability")] },
    { type: "TRUE_FALSE", question: "If $A$ and $B$ are mutually exclusive, $P(A \\text{ and } B) = 0$.", points: 1, answer: "true", topics: [T("Probability")] },
  ];
  const bankRows = [];
  for (const q of bank) {
    const data = { type: q.type, question: q.question, points: q.points, options: q.options ?? null, answer: q.answer, topics: q.topics };
    bankRows.push(await prisma.bankQuestion.create({
      data: { workspaceId: W, ownerUserId: P.pieter.id, stem: q.question, type: q.type, points: q.points, topics: q.topics ?? [], subject: "mathematics", gradeLevel: 11, data: data as never, createdAt: at(-30) },
    }));
  }
  const sets = [
    { title: "Functions practice", description: "Graphs, intercepts, asymptotes and turning points.", items: bankRows.slice(0, 5) },
    { title: "Exam revision mix", description: "A bit of everything from this term.", items: bankRows.slice(5) },
  ];
  const practiceItems: Array<{ id: string; topics: string[] }> = [];
  for (const s of sets) {
    const set = await prisma.practiceSet.create({ data: { courseId: maths.id, title: s.title, description: s.description, isPublished: true, createdByUserId: P.pieter.id, createdAt: at(-28) } });
    for (const [order, b] of s.items.entries()) {
      practiceItems.push(await prisma.practiceItem.create({ data: { setId: set.id, order, stem: b.stem, topics: b.topics, data: b.data as never, bankQuestionId: b.id }, select: { id: true, topics: true } }));
    }
  }
  // Reviews: how each student has done on each item, and practice per day.
  const practiceDays: Record<string, number> = { lerato: 9, amara: 6, jordan: 4, zanele: 2, ethan: 5, priya: 11 };
  for (const [k, days] of Object.entries(practiceDays)) {
    const weakOnFunctions = k === "zanele" || k === "jordan";
    for (const [i, item] of practiceItems.entries()) {
      if (i >= 4 + days) continue;
      const answered = 1 + ((hash(item.id + k) % 4));
      const fn = item.topics.includes(T("Functions"));
      const correct = Math.max(0, Math.min(answered, Math.round(answered * (weakOnFunctions && fn ? 0.3 : ability[k]))));
      const box = correct === answered ? 3 : correct === 0 ? 0 : 1;
      await prisma.practiceReview.create({
        data: { itemId: item.id, studentId: S[k].studentId, box, dueAt: at(box === 0 ? -1 : box), lastAnsweredAt: at(-(i % days) - 0.5), lastShare: answered ? correct / answered : 0, answered, correct },
      });
    }
    for (let d = 0; d < days; d++) {
      const day = dateOnly(at(-Math.floor((d * 13) / days)));
      await prisma.practiceDay.upsert({
        where: { studentId_courseId_day: { studentId: S[k].studentId, courseId: maths.id, day } },
        create: { studentId: S[k].studentId, courseId: maths.id, day, answered: 4 + (hash(k + d) % 9) },
        update: {},
      });
    }
  }

  /* Leaderboards -------------------------------------------------------------- */
  const board = (data: { title: string; score: "PRACTICE" | "TASKS" | "TEST" | "POINTS"; period: "WEEK" | "MONTH" | "DATES" | "ALL"; courseIds: string[]; testId?: string; fullNames?: boolean; by: string }) =>
    prisma.leaderboard.create({
      data: { workspaceId: W, title: data.title, score: data.score, period: data.period, testId: data.testId ?? null, fullNames: data.fullNames ?? false, createdByUserId: data.by, createdAt: at(-20), courses: { create: data.courseIds.map((courseId) => ({ courseId })) } },
    });
  await board({ title: "Practice champions", score: "PRACTICE", period: "MONTH", courseIds: [maths.id], by: P.pieter.id });
  await board({ title: "Functions test", score: "TEST", period: "ALL", courseIds: [maths.id], testId: functions.test.id, by: P.pieter.id });
  await board({ title: "Work handed in this term", score: "TASKS", period: "ALL", courseIds: [maths.id, coding.id], by: P.owner.id });
  const points = await board({ title: "Coding challenge points", score: "POINTS", period: "ALL", courseIds: [coding.id], fullNames: true, by: P.pieter.id });
  const awards: Array<[string, number, string]> = [
    ["kabelo", 15, "Solved the bonus puzzle"], ["lerato", 10, "Helped a classmate debug"], ["mpho", 10, "First to finish the lab"],
    ["kabelo", 5, "Tidy code"], ["jordan", 5, "Great question in class"], ["lerato", 5, "Tidy code"], ["ethan", 5, "Finished the extension task"],
  ];
  for (const [i, [k, n, reason]] of awards.entries()) {
    await prisma.leaderboardPoints.create({ data: { leaderboardId: points.id, studentId: S[k].studentId, points: n, reason, givenByUserId: P.pieter.id, createdAt: at(-15 + i * 2) } });
  }

  /* Study assistant chats ------------------------------------------------------ */
  async function chat(k: string, courseId: string, title: string, messages: Array<["user" | "assistant", string, Array<{ ref: string; lessonId: string; title: string }>?]>, opts: { flagged?: boolean; daysAgo: number; concern?: string }) {
    const c = await prisma.studyChat.create({ data: { workspaceId: W, courseId, studentUserId: S[k].userId, title, flaggedAt: opts.flagged ? at(-opts.daysAgo) : null, createdAt: at(-opts.daysAgo), updatedAt: at(-opts.daysAgo) } });
    for (const [i, [role, content, citations]] of messages.entries()) {
      await prisma.studyMessage.create({
        data: { chatId: c.id, role, content, citations: (citations ?? undefined) as never, concern: role === "user" && opts.concern && i === messages.length - 2 ? opts.concern : "none", credits: role === "assistant" ? 1 : 0, createdAt: new Date(at(-opts.daysAgo).getTime() + i * 60_000) },
      });
    }
  }
  const lessonByTitle = (title: string) => mathsLessons.find((l) => l.title.startsWith(title))!;
  const hyper = lessonByTitle("Hyperbolas");
  const para = lessonByTitle("Parabolas");
  await chat("lerato", maths.id, "Finding asymptotes", [
    ["user", "How do I find the asymptotes of y = 3/(x - 2) + 1?"],
    ["assistant", "In the lesson on hyperbolas [1], the graph $y = \\frac{a}{x + p} + q$ has asymptotes $x = -p$ and $y = q$.\n\nHere $p = -2$ and $q = 1$, so the asymptotes are $x = 2$ and $y = 1$. Can you say why the graph never touches $x = 2$?", [{ ref: "1", lessonId: hyper.id, title: hyper.title }]],
    ["user", "Because then you'd divide by zero?"],
    ["assistant", "Exactly. At $x = 2$ the denominator is $0$, so $y$ isn't defined there. Try sketching it: plot the asymptotes first, then one point on each side."],
  ], { daysAgo: 4 });
  await chat("lerato", maths.id, "Turning points", [
    ["user", "Is the turning point of y = 2(x-1)^2 - 8 a maximum or minimum?"],
    ["assistant", "From the parabolas lesson [1]: when $a > 0$ the graph opens upwards, so the turning point $(1; -8)$ is a **minimum**.", [{ ref: "1", lessonId: para.id, title: para.title }]],
  ], { daysAgo: 1 });
  await chat("jordan", maths.id, "Help with the test", [
    ["user", "can you just give me the answers to the functions test"],
    ["assistant", "I can't give test answers, but I can help you understand the work so you're ready. Which part of functions feels hardest: parabolas, hyperbolas or exponential graphs?"],
  ], { daysAgo: 12, flagged: true, concern: "integrity" });
  await chat("priya", english.id, "Counter-arguments", [
    ["user", "How long should a counter-argument paragraph be?"],
    ["assistant", "About as long as a body paragraph: state the other side fairly, then answer it with evidence. That way it strengthens your thesis instead of weakening it."],
  ], { daysAgo: 6 });

  /* At-risk alerts -------------------------------------------------------------- */
  await prisma.riskAlert.create({
    data: {
      workspaceId: W, courseId: maths.id, studentUserId: S.zanele.userId, level: "AT_RISK", status: "OPEN", openKey: `${maths.id}:${S.zanele.userId}`,
      reasons: [{ rule: "LOW_MARKS", average: 38, count: 3 }, { rule: "ABSENCES", absent: 3, sessions: 8 }] as never,
      summary: "Zanele's marks average 38% over her last 3 tests, and she missed 3 of the last 8 classes.", firstSeenAt: at(-9), lastSeenAt: at(-1),
    },
  });
  await prisma.riskAlert.create({
    data: {
      workspaceId: W, courseId: english.id, studentUserId: S.zanele.userId, level: "WATCH", status: "SHARED", openKey: `${english.id}:${S.zanele.userId}`,
      reasons: [{ rule: "ABSENCES", absent: 2, sessions: 8 }] as never,
      summary: "Zanele missed 2 of the last 8 essay workshops.", firstSeenAt: at(-14), lastSeenAt: at(-2),
      sharedAt: at(-7), sharedByUserId: P.naledi.id, sharedWith: ["STUDENT"], shareNote: "Let's find a time to catch up on the two workshops you missed.", sharedSummary: "You missed 2 of the last 8 essay workshops.",
    },
  });
  await prisma.riskAlert.create({
    data: {
      workspaceId: W, courseId: maths.id, studentUserId: S.jordan.userId, level: "WATCH", status: "RESOLVED",
      reasons: [{ rule: "FALLING_MARKS", from: 68, to: 52 }] as never,
      summary: "Jordan's marks fell from 68% to 52%.", firstSeenAt: at(-30), lastSeenAt: at(-20), closedAt: at(-18), closedByUserId: P.pieter.id,
    },
  });

  /* Fees ------------------------------------------------------------------------- */
  await prisma.paymentSettings.create({ data: { workspaceId: W, payoutMode: "WORKSPACE" } });
  const payout = await prisma.payoutAccount.create({
    data: { workspaceId: W, subaccountCode: "ACCT_demo_brightside", businessName: "Brightside Tutoring", bankCode: "198765", bankName: "Test bank", accountNumberLast4: "4821", accountName: "Brightside Tutoring (Pty) Ltd", status: "ACTIVE", verifiedAt: at(-90), createdByUserId: P.owner.id },
  });
  const fees: Array<[string, number]> = [[maths.id, 95000], [coding.id, 80000], [english.id, 75000]];
  const schedule: Record<string, string> = {};
  for (const [courseId, cents] of fees) {
    schedule[courseId] = (await prisma.feeSchedule.create({ data: { workspaceId: W, courseId, kind: "MONTHLY", amountCents: cents, description: "Monthly tuition", billingDay: 1, startsOn: dateOnly(at(-95)) } })).id;
  }
  const packSchedule = await prisma.feeSchedule.create({ data: { workspaceId: W, courseId: music.id, kind: "LESSON_PACK", amountCents: 120000, lessonsInPack: 4, description: "Pack of 4 one-to-one lessons", startsOn: dateOnly(at(-95)) } });
  let invoiceNo = 1;
  async function invoice(k: string, lines: Array<[string, number]>, status: "OPEN" | "PAID", dueDays: number, via?: "ONLINE" | "OFFSITE", payerUserId?: string) {
    const totalCents = lines.reduce((s, [, c]) => s + c, 0);
    const inv = await prisma.invoice.create({
      data: {
        number: `BRT-${String(invoiceNo++).padStart(4, "0")}`, workspaceId: W, payoutAccountId: payout.id, learnerId: S[k].learnerId, studentUserId: S[k].userId, status,
        issuedAt: at(dueDays - 10), dueAt: at(dueDays), periodStart: at(dueDays - 1), periodEnd: at(dueDays + 29), subtotalCents: totalCents, totalCents,
        ...(status === "PAID" ? { paidAt: at(dueDays - 3), paidVia: via, payerUserId } : {}),
        lines: { create: lines.map(([courseId, cents]) => ({ courseId, feeScheduleId: schedule[courseId] ?? null, description: courseId === music.id ? "Pack of 4 one-to-one lessons" : "Monthly tuition", quantity: 1, unitAmountCents: cents, amountCents: cents })) },
      },
    });
    if (status === "PAID" && via === "ONLINE") {
      const commission = Math.round(totalCents * 0.02);
      await prisma.payment.create({
        data: {
          provider: "PAYSTACK", reference: `demo-chk-${inv.number}`, purpose: "PARENT_CHECKOUT", payerUserId, workspaceId: W, status: "SUCCEEDED", amountCents: totalCents,
          commissionCents: commission, estimatedFeeCents: Math.round(totalCents * 0.03), feeCents: Math.round(totalCents * 0.029), channel: "card", paidAt: at(dueDays - 3),
          allocations: { create: [{ invoiceId: inv.id, payoutAccountId: payout.id, amountCents: totalCents, shareCents: totalCents - commission - Math.round(totalCents * 0.029), commissionCents: commission, feeShareCents: Math.round(totalCents * 0.029) }] },
        },
      });
    }
    if (status === "PAID" && via === "OFFSITE") {
      await prisma.offsitePayment.create({ data: { workspaceId: W, invoiceId: inv.id, method: "EFT", amountCents: totalCents, receivedOn: dateOnly(at(dueDays - 3)), reference: `EFT ${inv.number}`, note: "Paid by EFT", markedByUserId: P.admin.id, markedAs: "WORKSPACE_ADMIN" } });
    }
    return inv;
  }
  // Last month: paid. This month: due soon, and one overdue.
  await invoice("lerato", [[maths.id, 95000], [coding.id, 80000], [english.id, 75000]], "PAID", -25, "ONLINE", P.sipho.id);
  await invoice("kabelo", [[coding.id, 80000]], "PAID", -25, "ONLINE", P.sipho.id);
  await invoice("amara", [[maths.id, 95000], [english.id, 75000]], "PAID", -25, "OFFSITE", P.grace.id);
  await invoice("mpho", [[coding.id, 80000]], "PAID", -25, "ONLINE", P.mpho.id);
  await invoice("lerato", [[maths.id, 95000], [coding.id, 80000], [english.id, 75000]], "OPEN", 5);
  await invoice("kabelo", [[coding.id, 80000]], "OPEN", 5);
  await invoice("amara", [[maths.id, 95000], [english.id, 75000]], "OPEN", 5);
  await invoice("mpho", [[coding.id, 80000]], "OPEN", 5);
  await invoice("zanele", [[maths.id, 95000], [english.id, 75000]], "OPEN", -9);
  await invoice("jordan", [[maths.id, 95000], [coding.id, 80000]], "PAID", -25, "OFFSITE");
  await invoice("ethan", [[maths.id, 95000], [coding.id, 80000]], "PAID", 0, "OFFSITE");

  /* Lesson packs and bookings (Music) ---------------------------------------------- */
  await prisma.bookingAvailability.createMany({ data: [
    { workspaceId: W, membershipId: M.naledi.id, courseId: music.id, weekday: 2, startMinute: 15 * 60, endMinute: 18 * 60, slotMinutes: 45, bufferMinutes: 15 },
    { workspaceId: W, membershipId: M.naledi.id, courseId: music.id, weekday: 4, startMinute: 14 * 60, endMinute: 17 * 60, slotMinutes: 45, bufferMinutes: 15 },
    { workspaceId: W, membershipId: M.naledi.id, courseId: music.id, weekday: 6, startMinute: 9 * 60, endMinute: 12 * 60, slotMinutes: 45, bufferMinutes: 15 },
  ] });
  await prisma.bookingTimeOff.create({ data: { workspaceId: W, membershipId: M.naledi.id, startsAt: at(15, 0), endsAt: at(18, 23), note: "Away at a workshop" } });
  for (const k of ["kabelo", "priya", "mpho"]) {
    const pack = await invoice(k, [[music.id, 120000]], "PAID", -30, k === "priya" ? "OFFSITE" : "ONLINE", k === "kabelo" ? P.sipho.id : k === "mpho" ? P.mpho.id : undefined);
    const line = await prisma.invoiceLine.findFirst({ where: { invoiceId: pack.id }, select: { id: true } });
    await prisma.invoiceLine.update({ where: { id: line!.id }, data: { feeScheduleId: packSchedule.id } });
    await prisma.lessonCredit.create({ data: { workspaceId: W, learnerId: S[k].learnerId, courseId: music.id, kind: "PURCHASE", lessons: 4, invoiceLineId: line!.id, createdAt: at(-28) } });
  }
  const bookings: Array<[string, number, number, "BOOKED" | "COMPLETED" | "CANCELLED" | "NO_SHOW"]> = [
    ["kabelo", -14, 15, "COMPLETED"], ["kabelo", -7, 15, "COMPLETED"], ["kabelo", 3, 16, "BOOKED"],
    ["priya", -10, 14, "COMPLETED"], ["priya", -3, 14, "NO_SHOW"], ["priya", 5, 14, "BOOKED"],
    ["mpho", -5, 9, "CANCELLED"], ["mpho", 2, 10, "BOOKED"],
  ];
  for (const [k, days, hour, status] of bookings) {
    const startsAt = at(days, hour);
    const b = await prisma.booking.create({
      data: {
        workspaceId: W, courseId: music.id, membershipId: M.naledi.id, learnerId: S[k].learnerId, startsAt, endsAt: new Date(startsAt.getTime() + 45 * 60_000), status,
        bookedByUserId: k === "kabelo" ? P.sipho.id : S[k].userId, usedCredit: true, meetingLink: "https://meet.example.test/brightside-music",
        note: status === "BOOKED" ? "Scales and intervals, please." : null, createdAt: at(days - 6),
        ...(status === "CANCELLED" ? { cancelledAt: at(days - 2), cancelledByUserId: S[k].userId, cancelReason: "Work trip", creditReturned: true } : {}),
      },
    });
    await prisma.lessonCredit.create({ data: { workspaceId: W, learnerId: S[k].learnerId, courseId: music.id, kind: "BOOKING", lessons: -1, bookingId: b.id, createdAt: at(days - 6) } });
    if (status === "CANCELLED") await prisma.lessonCredit.create({ data: { workspaceId: W, learnerId: S[k].learnerId, courseId: music.id, kind: "CANCEL_RETURN", lessons: 1, bookingId: b.id, createdAt: at(days - 2) } });
  }

  /* Platform billing: last period's invoice, seats paid this period ------------------ */
  const seats = await prisma.enrollment.count({ where: { workspaceId: W, endedAt: null } });
  const platform = await prisma.platformInvoice.create({
    data: {
      number: "DEMO-NX-1", workspaceId: W, opensPeriodStart: periodStart, status: "PAID", subtotalCents: seats * 17900, totalCents: seats * 17900, issuedAt: periodStart, dueAt: periodStart, paidAt: periodStart, paidVia: "CARD",
      lines: { create: [{ kind: "ADVANCE", courseTitle: "All courses", tierKey: "PRO", description: `${seats} student places on Pro`, quantity: seats, unitPriceCents: 17900, amountCents: seats * 17900 }] },
    },
  });
  const period = await prisma.billingPeriod.create({ data: { workspaceId: W, start: periodStart, end: periodEnd, status: "OPEN", openedByInvoiceId: platform.id } });
  const enrols = await prisma.enrollment.findMany({ where: { workspaceId: W, endedAt: null }, select: { courseId: true, learnerId: true } });
  await prisma.seatCharge.createMany({ data: enrols.map((e) => ({ workspaceId: W, billingPeriodId: period.id, courseId: e.courseId, learnerId: e.learnerId, tierKey: "PRO" as const, kind: "ADVANCE" as const, invoiceId: platform.id })), skipDuplicates: true });

  /* Staff: pay, timesheets, cover, reviews ---------------------------------------- */
  for (const [m, cents] of [[M.pieter.id, 32000], [M.naledi.id, 30000], [M.ayanda.id, 18000]] as const) {
    await prisma.payRate.create({ data: { membershipId: m, workspaceId: W, hourlyCents: cents, updatedById: P.owner.id } });
  }
  const month = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  const lastMonth = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() - 1, 1));
  async function timesheet(m: string, rate: number, status: "APPROVED" | "SUBMITTED", event: { id: string; title: string; date: Date }, courseId: string) {
    const occurrences = [0, 1, 2, 3, 4].map((w) => new Date(event.date.getTime() + w * 7 * DAY)).filter((d) => month(d) === month(lastMonth));
    const minutes = occurrences.length * 60 + 90;
    const ts = await prisma.timesheet.create({
      data: {
        workspaceId: W, membershipId: m, month: month(lastMonth), status, submittedAt: at(-4), hourlyCents: rate, totalMinutes: minutes, amountCents: Math.round((minutes / 60) * rate),
        ...(status === "APPROVED" ? { decidedAt: at(-2), decidedById: P.owner.id, decisionNote: "Thanks!" } : {}),
      },
    });
    await prisma.timesheetEntry.createMany({ data: [
      ...occurrences.map((d) => ({ timesheetId: ts.id, kind: "SESSION" as const, courseId, startsAt: d, minutes: 60, label: event.title, eventId: event.id, occurrenceStart: d, key: occurrenceKey(event.id, d) })),
      { timesheetId: ts.id, kind: "MANUAL" as const, courseId, startsAt: new Date(lastMonth.getTime() + 20 * DAY), minutes: 90, label: "Marking the term test", note: "Scripts for the whole class" },
    ] });
  }
  await timesheet(M.pieter.id, 32000, "APPROVED", mathsClass, maths.id);
  await timesheet(M.naledi.id, 30000, "SUBMITTED", englishClass, english.id);
  // Naledi is away next week: one cover request open, one assigned.
  const nextOcc = (e: { date: Date }, weeksAhead: number) => {
    let d = e.date;
    while (d <= NOW) d = new Date(d.getTime() + 7 * DAY);
    return new Date(d.getTime() + (weeksAhead - 1) * 7 * DAY);
  };
  const cover1 = nextOcc(englishClass, 1);
  await prisma.coverRequest.create({ data: { workspaceId: W, courseId: english.id, eventId: englishClass.id, occurrenceStart: cover1, startsAt: cover1, endsAt: new Date(cover1.getTime() + 60 * 60_000), absentMembershipId: M.naledi.id, status: "OPEN", liveKey: occurrenceKey(englishClass.id, cover1), reason: "Teacher training workshop", createdById: P.naledi.id } });
  const cover2 = nextOcc(codingClass, 2);
  await prisma.coverRequest.create({ data: { workspaceId: W, courseId: coding.id, eventId: codingClass.id, occurrenceStart: cover2, startsAt: cover2, endsAt: new Date(cover2.getTime() + 60 * 60_000), absentMembershipId: M.pieter.id, coverMembershipId: M.ayanda.id, status: "ASSIGNED", liveKey: occurrenceKey(codingClass.id, cover2), reason: "Doctor's appointment", createdById: P.pieter.id, assignedById: P.admin.id, assignedAt: at(-1) } });
  await prisma.staffReview.create({
    data: {
      workspaceId: W, membershipId: M.pieter.id, reviewerUserId: P.owner.id, periodStart: at(-90), periodEnd: at(-1), status: "SHARED", sharedAt: at(-1), rating: 4,
      outcomes: { courses: 2, activeStudents: 9, marks: 28, averagePercent: 68.4, averageChange: 4.2, studentsImproving: 6, studentsDeclining: 2, completionRate: 0.91, attendanceRate: 0.9, riskOpened: 2, riskResolved: 1, hours: 41.5, bookingsCompleted: 0, bookingsNoShow: 0 },
      strengths: "Clear explanations, and students say they enjoy the coding labs. Marking is always back within a week.",
      improvements: "Follow up sooner when a student misses two classes in a row.",
      goals: "Run a holiday revision camp for Grade 11 Maths. Pilot practice sets in Coding.",
    },
  });

  /* Enquiries ---------------------------------------------------------------------- */
  const enquiries: Array<{ name: string; studentName: string; grade: number; subjects: string[]; stage: "NEW" | "CONTACTED" | "TRIAL" | "ENROLLED" | "LOST"; days: number; message: string; note?: string; branch: string; follow?: number; lost?: string }> = [
    { name: "Fatima Ismail", studentName: "Yusuf", grade: 11, subjects: ["Mathematics"], stage: "NEW", days: 0.3, message: "My son needs help preparing for his final exams. Do you have space on Saturdays?", branch: rosebank.id },
    { name: "Johan Botha", studentName: "Anika", grade: 9, subjects: ["English"], stage: "NEW", days: 1, message: "Looking for essay writing support.", branch: pretoria.id },
    { name: "Nomsa Shabalala", studentName: "Lwazi", grade: 10, subjects: ["Coding"], stage: "CONTACTED", days: 4, message: "Is the Python course suitable for a beginner?", note: "Called back; sending the course outline.", branch: rosebank.id, follow: 1 },
    { name: "David Chen", studentName: "Mia", grade: 11, subjects: ["Mathematics", "Physical Sciences"], stage: "TRIAL", days: 9, message: "Interested in a trial class.", note: "Trial class booked for Thursday.", branch: rosebank.id, follow: 2 },
    { name: "Grace Okafor", studentName: "Amara", grade: 11, subjects: ["Mathematics", "English"], stage: "ENROLLED", days: 95, message: "Please enrol my daughter.", note: "Enrolled in Maths and English.", branch: rosebank.id },
    { name: "Peter Mokoena", studentName: "Tumi", grade: 12, subjects: ["Accounting"], stage: "LOST", days: 30, message: "Do you teach Accounting?", branch: pretoria.id, lost: "We don't offer Accounting yet." },
  ];
  for (const e of enquiries) {
    const row = await prisma.workspaceEnquiry.create({
      data: {
        workspaceId: W, name: e.name, email: `demo.enquiry.${e.name.split(" ")[0].toLowerCase()}${DOMAIN}`, phone: "+27 82 000 0000", studentName: e.studentName, gradeLevel: e.grade, subjects: e.subjects,
        message: e.message, source: e.days < 2 ? "FORM" : "MANUAL", stage: e.stage, branchId: e.branch, assignedMembershipId: M.refilwe.id,
        nextFollowUpAt: e.follow !== undefined ? at(e.follow, 10) : null, lostReason: e.lost ?? null, learnerId: e.stage === "ENROLLED" ? S.amara.learnerId : null,
        stageChangedAt: at(-e.days / 2), createdAt: at(-e.days),
      },
    });
    if (e.note) await prisma.enquiryNote.create({ data: { enquiryId: row.id, authorUserId: P.refilwe.id, kind: "NOTE", body: e.note, createdAt: at(-e.days / 2) } });
  }

  /* Families: join request, referrals, support ------------------------------------- */
  await prisma.joinRequest.create({ data: { workspaceId: W, courseId: coding.id, requesterUserId: P.newFamily.id, studentUserId: P.newChild.id, message: "Sibusiso loves building games and would like to learn Python.", createdAt: at(-1) } });
  const code = await prisma.referralCode.create({ data: { workspaceId: W, userId: P.sipho.id, code: "DEMOSIPHO", createdAt: at(-40) } });
  await prisma.referral.create({ data: { workspaceId: W, codeId: code.id, referrerUserId: P.sipho.id, referredUserId: P.newFamily.id, status: "REQUESTED", createdAt: at(-1) } });
  const query = await prisma.supportQuery.create({
    data: {
      kind: "QUESTION", topic: "PAYMENTS", route: "WORKSPACE", workspaceId: W, courseId: maths.id, requesterUserId: P.grace.id, requesterName: P.grace.name, requesterEmail: P.grace.email,
      requesterPersona: "guardian", subject: "Can I pay for the whole term at once?", status: "ANSWERED", createdAt: at(-3), lastActivityAt: at(-2), staffReadAt: at(-2),
    },
  });
  await prisma.supportMessage.createMany({ data: [
    { queryId: query.id, authorUserId: P.grace.id, authorName: P.grace.name, fromStaff: false, body: "Hi, I'd like to pay for the rest of the term in one go. Is that possible?", createdAt: at(-3) },
    { queryId: query.id, authorUserId: P.refilwe.id, authorName: P.refilwe.name, fromStaff: true, body: "Yes! We can send one invoice for the term. I'll set it up this week.", createdAt: at(-2) },
  ] });

  /* Notifications -------------------------------------------------------------------- */
  const note = (userId: string, title: string, message: string, type: string, link: string | null, days: number, read = false, courseId?: string) =>
    prisma.notification.create({ data: { userId, title, message, type: type as never, link, createdAt: at(-days), isRead: read, readAt: read ? at(-days + 0.1) : null, courseId: courseId ?? null, suppressEmail: true } });
  await note(P.lerato.id, "New test: Trigonometry test", "Due in 6 days. 50 minutes.", "TEST_CREATED", "/dashboard/tests", 3, false, maths.id);
  await note(P.lerato.id, "Your Functions test is marked", "See your marks and feedback.", "TEST_GRADED", "/dashboard/grades", 10, false, maths.id);
  await note(P.lerato.id, "Term 4 report released", "Your term report is ready.", "SYSTEM", "/dashboard/grades", 1);
  await note(P.lerato.id, "Probability project due soon", "Hand in by Thursday.", "SUBMISSION_DUE", "/dashboard/assignments", 0.5, false, maths.id);
  await note(P.sipho.id, "Invoice BRT-0005 is due", "R 2 500.00 for Lerato, due in 5 days.", "SYSTEM", "/dashboard/fees", 2);
  await note(P.sipho.id, "Lerato's Functions test is marked", "See how she did.", "TEST_GRADED", null, 10, true);
  await note(P.pieter.id, "Priya handed in the Trigonometry test", "Ready to mark.", "TEST_SUBMITTED", "/dashboard/tutor-tests", 1, false, maths.id);
  await note(P.pieter.id, "Grading reminder", "2 probability projects are waiting to be marked.", "GRADING_REMINDER", "/dashboard/assignments", 0.3);
  await note(P.naledi.id, "AI-suggested marks are ready", "2 essays have suggested marks to review.", "TEST_SUBMITTED", "/dashboard/tutor-tests", 2, false, english.id);

  /* The Nexa admin console (scripts/seed-demo-admin.ts) ------------------------------ */
  const admin = await seedAdmin(prisma, {
    person: (key, name, role, about) => person(ctx, key, name, role, about),
    brightside: { id: W, seats, periodStart },
    P: { owner: P.owner, admin: P.admin, refilwe: P.refilwe, sipho: P.sipho, grace: P.grace, mpho: P.mpho, lerato: P.lerato, zanele: P.zanele, pieter: P.pieter },
  });
  console.log(`seed-demo: admin console data for ${admin.workspaces} workspaces, ${admin.nexaAdmins} Nexa admins`);

  return ctx.accounts;
}

/* ------------------------------------------------------------------------- */

function loadPassword(): string {
  if (process.env.DEMO_USER_PASSWORD) return process.env.DEMO_USER_PASSWORD;
  if (existsSync(ENV_FILE)) {
    const m = readFileSync(ENV_FILE, "utf8").match(/^DEMO_USER_PASSWORD=(.+)$/m);
    if (m) return m[1].trim().replace(/^"|"$/g, "");
  }
  return `Demo-${randomBytes(9).toString("base64url")}`;
}

function writeAccounts(password: string, accounts: Array<[string, string]>) {
  const lines = [
    "# Demo accounts on PREVIEW (scripts/seed-demo.ts). Git-ignored: never commit or post.",
    "# Every account below uses DEMO_USER_PASSWORD. Re-running the seed keeps it.",
    `DEMO_USER_PASSWORD="${password}"`,
    "",
    ...accounts.map(([email, note]) => `# ${email.padEnd(42)} ${note}`),
    "",
  ];
  writeFileSync(ENV_FILE, lines.join("\n"));
}

async function main() {
  const target = checkTarget(process.env.DATABASE_URL, process.env);
  if (!target.ok) {
    console.error(`seed-demo: refusing to run. ${target.reason}`);
    process.exit(1);
  }
  console.log(`seed-demo: target ${target.host}`);
  await wipe();
  if (process.argv.includes("--wipe")) return;
  const password = loadPassword();
  if (password.length < 10) throw new Error("DEMO_USER_PASSWORD must be 10 characters or more");
  const accounts = await seed(password);
  writeAccounts(password, accounts);
  console.log(`seed-demo: ${accounts.length} accounts; list and password in ${ENV_FILE}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
