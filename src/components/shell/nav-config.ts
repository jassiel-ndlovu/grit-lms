/**
 * Sidebar navigation for the revamp shell, by the viewer's persona and
 * permissions (contracts/viewer.md, contracts/navigation.md). Pure data plus
 * the active-item rule, so it can be checked without a browser
 * (scripts/check-shell-nav.ts).
 *
 * Icons are lucide component names resolved in the client shell, which keeps
 * this file free of React and safe to import anywhere.
 *
 * A link with `requires` shows only when the viewer holds that permission.
 * That hides UI; the page and its actions still check on the server.
 */

import { staffScope, type Permission, type Persona, type Viewer, type ViewerWorkspace } from "@/lib/viewer-core";
import { assignmentRoutes } from "@/features/assignments/routes";
import { SERVICES } from "@/features/billing/catalogue";

export type NavIcon =
  | "home" | "book" | "calendar" | "test" | "assignment" | "grades"
  | "gradebook" | "analytics" | "users" | "settings" | "help" | "inbox" | "billing" | "fees";

/**
 * Each destination's icon colour: a CSS variable set in globals.css and per
 * theme in themes.css (`--nav-*`, light and dark). Keyed by destination
 * kind, never by position, so Tests is the same teal in every role's
 * sidebar. "profile" is used only by the legacy shell.
 *
 * Icons are filled (22 Nov): `navHue` is the outline, which clears 3:1 on
 * the sidebar (scripts/check-themes.ts), and `navFill` is the fill, the same
 * hue mixed into the sidebar by `--nav-fill-mix` (more on the active row).
 * So the outline is the darker shade in light mode and the lighter one in
 * dark mode, in every theme, with no colour written here.
 */
export type NavHue = NavIcon | "profile";
export const navHue = (key: NavHue) => `var(--nav-${key})`;
export const navFill = (key: NavHue, active = false) =>
  `color-mix(in oklab, var(--nav-${key}) var(${active ? "--nav-fill-mix-active" : "--nav-fill-mix"}), var(--sidebar))`;

export interface NavLink {
  label: string;
  href: string;
  icon: NavIcon;
  /** Extra words the command palette matches on. */
  keywords?: string[];
  /** Shown only when the viewer holds this permission. */
  requires?: Permission;
  /** Shown only to staff whose role covers the whole workspace: no tutors or branch roles (viewer.md Draft 1.17). */
  wholeWorkspace?: boolean;
  /** Shown only in an organisation, not a solo tutor's workspace (viewer.md Draft 1.24). */
  organisation?: boolean;
  /** Shown only with billing on (BILLING=1). */
  billing?: boolean;
  /** Shown to whoever pays fees: fees.pay, or a learner whose own fees are visible to them (the Fees page's isPayer). */
  payer?: boolean;
}

export interface NavSection {
  /** Omit for the unlabelled top group. */
  label?: string;
  items: NavLink[];
}

const HOME: NavLink = { label: "Home", href: "/dashboard", icon: "home", keywords: ["dashboard", "overview"] };
const CALENDAR: NavLink = { label: "Calendar", href: "/dashboard/calendar", icon: "calendar", keywords: ["schedule", "events", "timetable"] };
/** Extra lessons with a tutor (viewer.md Draft 1.21). */
const BOOKINGS: NavLink = { label: "Bookings", href: "/dashboard/bookings", icon: "calendar", keywords: ["book", "lesson", "session", "one-to-one", "availability", "hours"] };
/** Paying fees: guardians (fees.pay), and adult students allowed to see their own fees (learner.paymentVisible). */
const PAY_FEES: NavLink = { label: "Fees", href: "/dashboard/fees", icon: "fees", keywords: ["pay", "invoices", "card"], payer: true, billing: true };
/** Listed courses a student (or a parent, for a child) asks to join (#206). */
const FIND_COURSES: NavLink = { label: "Find courses", href: "/dashboard/courses/browse", icon: "book", keywords: ["browse", "join", "enrol", "catalogue"] };
/** A student's or parent's referral link (viewer.md Draft 1.16). */
const REFER: NavLink = { label: "Refer a friend", href: "/dashboard/referrals", icon: "users", keywords: ["referral", "invite", "share", "link"] };
/** Hidden until the leaderboards service leaves "later" (contracts/leaderboards.md). */
const LEADERBOARDS: NavLink[] = SERVICES.leaderboards.status === "v1" ? [{ label: "Leaderboards", href: "/dashboard/leaderboards", icon: "analytics", keywords: ["competition", "ranking", "effort", "points"] }] : [];
const INBOX: NavLink ={ label: "Notifications", href: "/dashboard/notifications", icon: "inbox", keywords: ["inbox", "updates"] };

const BY_PERSONA: Record<Persona, NavSection[]> = {
  learner: [
    { items: [HOME, INBOX] },
    {
      label: "Learning",
      items: [
        { label: "Courses", href: "/dashboard/courses", icon: "book" },
        FIND_COURSES,
        CALENDAR,
        BOOKINGS,
        { label: "Tests", href: "/dashboard/tests", icon: "test", keywords: ["quiz", "assessment"] },
        { label: "Assignments", href: assignmentRoutes.index, icon: "assignment", keywords: ["submissions", "tasks"] },
        { label: "Grades", href: "/dashboard/grades", icon: "grades", keywords: ["marks", "results"], requires: "grades.view" },
        ...LEADERBOARDS,
      ],
    },
    { label: "Account", items: [PAY_FEES, REFER] },
  ],
  staff: [
    { items: [HOME, INBOX] },
    {
      label: "Teaching",
      items: [
        // Staff who only see courses (content.view) open them read-only.
        { label: "Courses", href: "/dashboard/manage-courses", icon: "book", keywords: ["lessons", "authoring"], requires: "content.view" },
        CALENDAR,
        { ...BOOKINGS, requires: "content.view" },
        { label: "Cover", href: "/dashboard/cover", icon: "calendar", keywords: ["absent", "away", "substitute", "stand in", "leave"], organisation: true },
        { label: "Tests", href: "/dashboard/tutor-tests", icon: "test", keywords: ["quiz", "grading", "marking"], requires: "courses.edit" },
        { label: "Assignments", href: assignmentRoutes.index, icon: "assignment", keywords: ["submissions", "marking"], requires: "courses.edit" },
        { label: "Gradebook", href: "/dashboard/gradebook", icon: "gradebook", keywords: ["marks", "weights"], requires: "grades.view" },
        { label: "Analytics", href: "/dashboard/analytics", icon: "analytics", keywords: ["performance"], requires: "courses.edit" },
        ...LEADERBOARDS.map((l) => ({ ...l, requires: "courses.edit" as const })),
      ],
    },
    {
      label: "People",
      items: [
        { label: "Students", href: "/dashboard/students", icon: "users", keywords: ["learners", "parents", "sign-in code", "accounts"], requires: "learners.invite" },
        // Shown without Pro too; the page says what opens it (viewer.md Draft 1.20).
        { label: "At risk", href: "/dashboard/at-risk", icon: "users", keywords: ["alerts", "falling marks", "missed work", "absent", "support"], requires: "grades.view" },
        { label: "Join requests", href: "/dashboard/join-requests", icon: "inbox", keywords: ["enrol", "approve", "listed", "waiting"], requires: "learners.invite" },
        { label: "Tutor outcomes", href: "/dashboard/outcomes", icon: "analytics", keywords: ["performance", "tutors", "results", "staff"], requires: "staff.reviews", organisation: true },
        { label: "Reviews", href: "/dashboard/reviews", icon: "users", keywords: ["appraisal", "feedback", "staff review"], organisation: true },
        { label: "Enquiries", href: "/dashboard/enquiries", icon: "inbox", keywords: ["leads", "new families", "pipeline", "follow up", "trial"], requires: "enquiries.manage" },
        { label: "Queries", href: "/dashboard/support", icon: "inbox", keywords: ["help", "questions", "support", "feedback", "problems"], requires: "enquiries.manage" },
        // listReferrals needs learners.invite for the whole workspace.
        { label: "Referrals", href: "/dashboard/referrals", icon: "users", keywords: ["referred", "families", "word of mouth"], requires: "learners.invite", wholeWorkspace: true },
        { label: "Members", href: "/dashboard/settings/members", icon: "users", keywords: ["tutors", "admins", "staff", "invite", "team"], requires: "members.invite" },
      ],
    },
    {
      label: "Organisation",
      items: [
        { label: "Timesheets", href: "/dashboard/timesheets", icon: "gradebook", keywords: ["hours", "pay", "payroll", "rate", "my timesheet"], organisation: true },
        // Shown without Plus too; the page says what opens it (billing.md Draft 1.17).
        { label: "Business", href: "/dashboard/business", icon: "analytics", keywords: ["reports", "income", "collected", "overdue", "students", "dashboard"], requires: "reports.view" },
        { label: "Fees", href: "/dashboard/fees", icon: "fees", keywords: ["parents", "invoices", "paid", "cash", "eft"], requires: "fees.manage", billing: true },
        { label: "Billing", href: "/dashboard/settings/billing", icon: "billing", keywords: ["plan", "payment", "invoice", "card"], requires: "billing.view", billing: true },
      ],
    },
  ],
  admin: [
    { items: [HOME, INBOX] },
    // The Nexa admin console (5 Dec): eight sections, each page's ribbon has
    // the section's other views (src/components/admin/routes.ts).
    {
      label: "Accounts",
      items: [
        { label: "Accounts", href: "/dashboard/admin/accounts", icon: "users", keywords: ["users", "people", "suspend", "impersonate", "password", "2fa", "merge"], requires: "admin.console" },
      ],
    },
    {
      label: "Workspaces",
      items: [
        { label: "Workspaces", href: "/dashboard/admin/workspaces", icon: "gradebook", keywords: ["organisations", "tutors", "trial", "comp", "tier", "credits", "suspend"], requires: "admin.console" },
      ],
    },
    {
      label: "Money",
      items: [
        { label: "Revenue", href: "/dashboard/admin/money", icon: "analytics", keywords: ["mrr", "recurring", "collections", "money in", "churn"], requires: "admin.console", billing: true },
        { label: "Payments", href: "/dashboard/admin/money/payments", icon: "billing", keywords: ["invoices", "refunds", "failed", "paystack", "reconciliation", "payouts"], requires: "admin.console", billing: true },
        { label: "Workspace billing", href: "/dashboard/admin/billing", icon: "billing", keywords: ["trial", "comp", "credit note", "plan"], requires: "admin.console", billing: true },
        { label: "Discount codes", href: "/dashboard/admin/billing/discount-codes", icon: "fees", keywords: ["coupon", "promo", "redemptions"], requires: "admin.console", billing: true },
      ],
    },
    {
      label: "Operations",
      items: [
        { label: "Platform health", href: "/dashboard/admin/ops", icon: "analytics", keywords: ["jobs", "cron", "email queue", "webhooks", "rate limits", "lockout", "drift"], requires: "admin.console" },
        { label: "Support", href: "/dashboard/admin/support", icon: "inbox", keywords: ["queries", "help", "feedback", "problems"], requires: "admin.console" },
        { label: "Enquiries", href: "/dashboard/admin/enquiries", icon: "inbox", keywords: ["contact form", "access requests", "leads", "organisations"], requires: "admin.console" },
        { label: "Onboarding", href: "/dashboard/admin/onboarding", icon: "users", keywords: ["organisations", "set up", "rollout", "branches"], requires: "admin.console" },
      ],
    },
    {
      label: "Trust and safety",
      items: [
        { label: "Sign-ins", href: "/dashboard/admin/safety", icon: "users", keywords: ["abuse", "failed sign-in", "sign-ups", "velocity", "ip", "block", "lockout", "locked"], requires: "admin.console" },
        { label: "Flagged study chats", href: "/dashboard/admin/safety/chats", icon: "inbox", keywords: ["concern", "wellbeing", "safety", "risk", "student", "assistant"], requires: "admin.console" },
        { label: "Announcements", href: "/dashboard/admin/safety/announcements", icon: "help", keywords: ["banner", "maintenance", "downtime", "notice", "news"], requires: "admin.console" },
      ],
    },
    {
      label: "Privacy",
      items: [
        { label: "Data requests", href: "/dashboard/admin/privacy", icon: "users", keywords: ["popia", "gdpr", "export", "delete my data", "erasure", "subject access"], requires: "admin.console" },
        { label: "Legal holds", href: "/dashboard/admin/privacy/holds", icon: "settings", keywords: ["litigation", "court", "preserve", "dispute"], requires: "admin.console" },
      ],
    },
    {
      label: "Audit",
      items: [
        { label: "Audit log", href: "/dashboard/admin/audit", icon: "assignment", keywords: ["history", "who", "changes", "log"], requires: "admin.console" },
      ],
    },
    {
      label: "Admin team",
      items: [
        { label: "Approvals", href: "/dashboard/admin/approvals", icon: "inbox", keywords: ["second admin", "four eyes", "requests", "approve", "reject"], requires: "admin.console" },
        { label: "Staff", href: "/dashboard/admin/staff", icon: "users", keywords: ["roles", "support", "finance", "engineering", "super admin", "sign-in rules", "refund threshold"], requires: "admin.console" },
      ],
    },
  ],
  // Guardians get their children's pages in Phase 1 (viewer.children).
  // Calendar: each child's sessions, one at a time (#149).
  guardian: [{ items: [HOME, INBOX] }, { label: "Learning", items: [CALENDAR, BOOKINGS, FIND_COURSES] }, { label: "Account", items: [PAY_FEES, REFER] }],
  none: [{ items: [HOME, INBOX] }],
};

/** Shown at the foot of every role's sidebar. */
export const FOOTER_LINKS: NavLink[] = [
  { label: "Settings", href: "/dashboard/settings", icon: "settings", keywords: ["preferences", "profile", "theme"] },
  { label: "Help", href: "/dashboard/help", icon: "help", keywords: ["support"] },
];

/** The parts of the viewer the nav reads; the whole Viewer also fits. */
export type NavViewer = Pick<Viewer, "persona" | "permissions"> & Partial<Pick<Viewer, "membership" | "mode" | "learner">> & { workspace?: Pick<ViewerWorkspace, "kind"> | null };

/**
 * The viewer's sections, with links they lack the permission for removed.
 * Billing links show only when `opts.billing` is true (the layout passes
 * isBillingEnabled()).
 */
export function navSectionsFor(viewer: NavViewer | null, opts: { billing?: boolean } = {}): NavSection[] {
  const persona = viewer?.persona ?? "none";
  const held = new Set(viewer?.permissions ?? []);
  const organisation = viewer?.workspace?.kind === "ORGANISATION";
  const whole = viewer !== null && staffScope(viewer as Viewer) === "WORKSPACE";
  const payer = held.has("fees.pay") || viewer?.learner?.paymentVisible === true;
  return (BY_PERSONA[persona] ?? BY_PERSONA.none)
    .map((s) => ({
      ...s,
      items: s.items.filter((l) => (!l.requires || held.has(l.requires)) && (!l.wholeWorkspace || whole) && (!l.organisation || organisation) && (!l.billing || opts.billing === true) && (!l.payer || payer)),
    }))
    .filter((s) => s.items.length > 0);
}

/**
 * The href to mark current: the longest one that equals the path or is a
 * path-segment prefix of it. "/dashboard" only matches itself, so Home is
 * not lit on every page.
 */
export function activeHref(pathname: string, hrefs: readonly string[]): string | null {
  let best: string | null = null;
  for (const href of hrefs) {
    const hit =
      pathname === href ||
      (href !== "/dashboard" && pathname.startsWith(href.endsWith("/") ? href : `${href}/`));
    if (hit && (best === null || href.length > best.length)) best = href;
  }
  return best;
}

/**
 * Pages shown without the sidebar, top bar or search: the student test
 * runner (`/dashboard/tests/<id>`), so a student can't leave a sitting by
 * accident (b/research/05 "Test runner"). Its pre-test and review pages keep
 * the shell. Also workspace setup (`/dashboard/onboarding`, a/ux/01 §4),
 * which draws its own header.
 */
export function isFocusRoute(pathname: string): boolean {
  if (pathname === "/dashboard/onboarding" || pathname.startsWith("/dashboard/onboarding/")) return true;
  const m = /^\/dashboard\/tests\/([^/]+)\/?$/.exec(pathname);
  return m != null && m[1] !== "pre-test" && m[1] !== "review";
}
