/**
 * Bulk onboarding (#216 phase 3): the pure checklist and progress rules,
 * covered by scripts/check-whitelabel.ts.
 */

export type BranchCounts = { teams: number; staff: number; invited: number; courses: number; students: number; events: number };

/** A branch's steps, in order, and how far along it is (0–100). */
export function branchProgress(c: BranchCounts) {
  const steps = [
    { key: "teams", label: "Teams set up", done: c.teams > 0 },
    { key: "staff", label: "Staff joined", done: c.staff > 0 },
    { key: "courses", label: "Courses in its teams", done: c.courses > 0 },
    { key: "students", label: "Students enrolled", done: c.students > 0 },
    { key: "calendar", label: "Classes on the calendar", done: c.events > 0 },
  ];
  return { steps, percent: Math.round((steps.filter((s) => s.done).length / steps.length) * 100), waitingOnInvites: c.invited };
}

export type OrgFacts = {
  branches: number;
  brand: boolean;
  brandAllowed: boolean;
  payout: boolean;
  fees: boolean;
  enquiryForm: boolean;
  staffImported: boolean;
  studentsImported: boolean;
  calendarImported: boolean;
};

/** Organisation-wide steps. Optional ones say so; branding only shows when the plan allows it. */
export function orgChecklist(f: OrgFacts) {
  return [
    { key: "branches", label: "Branches and teams (import \"Branches and teams\")", done: f.branches > 0, optional: false },
    { key: "staff", label: "Staff invited (import \"Tutors and admins\", with Teams)", done: f.staffImported, optional: false },
    { key: "students", label: "Students imported", done: f.studentsImported, optional: false },
    { key: "calendar", label: "Timetable imported", done: f.calendarImported, optional: true },
    { key: "payout", label: "Bank account for fees added", done: f.payout, optional: true },
    { key: "fees", label: "Fees set up", done: f.fees, optional: true },
    ...(f.brandAllowed ? [{ key: "brand", label: "Logo and sender name", done: f.brand, optional: true }] : []),
    { key: "enquiries", label: "Online enquiry form on", done: f.enquiryForm, optional: true },
  ];
}

/* ------------------------------------------------------------------------- */
/* Web address and subjects (a/ux/01, steps 1 and 2). Checked by             */
/* scripts/check-whitelabel.ts.                                              */
/* ------------------------------------------------------------------------- */

/** Words a workspace may not take as its web address: our own routes and names people would trust. */
export const RESERVED_SLUGS = new Set([
  "about", "account", "admin", "administrator", "api", "app", "apps", "auth", "billing", "blog", "contact", "dashboard",
  "design-system", "docs", "enquire", "faq", "fees", "forgot-password", "help", "home", "login", "logout", "mail",
  "nexa", "nexa-lms", "nexalms", "official", "pay", "payments", "pricing", "privacy", "privacy-policy", "register",
  "root", "security", "set-password", "settings", "signin", "signup", "sign-in", "sign-up", "staff", "static",
  "status", "support", "system", "terms", "terms-of-service", "test", "two-factor-setup", "verify-email", "w", "www",
]);

export type SlugCheck = { ok: true; slug: string } | { ok: false; message: string };

/** The web address someone typed, lower-cased and checked (uniqueness is the database's). */
export function checkSlug(input: string): SlugCheck {
  const slug = input.trim().toLowerCase();
  if (slug.length < 3 || slug.length > 48) return { ok: false, message: "A web address is 3 to 48 characters long." };
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return { ok: false, message: "Use lowercase letters, numbers and single hyphens, not at the start or end." };
  if (RESERVED_SLUGS.has(slug)) return { ok: false, message: "That web address is reserved. Choose another." };
  return { ok: true, slug };
}

export const MAX_SUBJECTS = 20;
export const MAX_SUBJECT_LENGTH = 60;

/** Subjects as saved: trimmed, single-spaced, duplicates dropped (ignoring case), blanks dropped. Null when one is too long or there are too many. */
export function normalizeSubjects(input: string[]): string[] | null {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    const s = raw.trim().replace(/\s+/g, " ");
    if (!s) continue;
    if (s.length > MAX_SUBJECT_LENGTH) return null;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out.length > MAX_SUBJECTS ? null : out;
}
