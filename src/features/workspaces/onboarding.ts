/**
 * Creating a workspace (ux/01, section 3; design 01 and 03, section 6).
 * The signed-in user becomes its OWNER and a Subscription row is billed to
 * their email. The trial is optional (owner decision 2026-11-20):
 *
 *   - with it: a 14-day TRIAL with no card and the trial caps (20 active
 *     students, 100 AI marks). Paying during the trial starts the first
 *     30 days when the trial ends (settle.ts, markInvoicePaid).
 *   - without it: READ_ONLY until the first payment, which starts the first
 *     period at once. Never paid, it is deleted 2 months later like an
 *     ended trial.
 *
 * With billing off (ONBOARDING=1 alone) every workspace gets the trial, with
 * no end date: nobody could pay. The billing job's first run starts its 14
 * days. AI use has the trial's limits meanwhile.
 *
 * Server only; takes the user so scripts can test it.
 */

import "server-only";

import { randomBytes } from "node:crypto";

import { AI_CREDITS } from "@/features/ai-credits/credits-math";
import { getBillingConfig } from "@/features/billing/data";
import { addCalendarMonths } from "@/features/payments/settlement-rules";
import { BillingError, isBillingEnabled } from "@/features/billing/errors";
import { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";

import { checkSlug, MAX_SUBJECT_LENGTH, MAX_SUBJECTS, normalizeSubjects } from "./onboarding-rules";

/** Trial caps (design 03, section 6). */
export const TRIAL_CAPS = [
  { meter: "ACTIVE_STUDENTS", limitQuantity: 20 },
  { meter: "AI_MARKS", limitQuantity: 100 },
] as const;

/** Nexa's AI cost for a workspace per 30 days while billing is off, in rand cents: credits aren't metered then. */
export const FREE_AI_SPEND_CENTS = AI_CREDITS.trialCredits;

/** How many workspaces one person may own, each with its own trial. */
export const MAX_OWNED_WORKSPACES = 3;

const DAY = 24 * 60 * 60 * 1000;

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-ZA", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "Thandi's practice" or "Thandi's organisation". */
export function placeholderName(userName: string, kind: "SOLO" | "ORGANISATION"): string {
  const first = userName.trim().split(/\s+/)[0] || "My";
  return `${first}'s ${kind === "SOLO" ? "practice" : "organisation"}`.slice(0, 80);
}

/** URL-safe slug from the name, with a short random suffix so it is unique. */
export function slugFor(name: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "workspace";
  return `${base}-${randomBytes(3).toString("hex")}`;
}

export async function createWorkspaceFor(
  user: { id: string; name: string; email: string; emailVerified: boolean },
  input: { kind: "SOLO" | "ORGANISATION"; name?: string; timezone?: string; trial?: boolean },
  now: Date = new Date(),
) {
  if (!user.emailVerified) throw new BillingError("FORBIDDEN", "Verify your email address first");
  const role = await prisma.user.findUnique({ where: { id: user.id }, select: { role: true, roleUnconfirmed: true } });
  if (!role || role.roleUnconfirmed || (role.role !== "TUTOR" && role.role !== "ADMIN")) {
    throw new BillingError("FORBIDDEN", "Only tutors can set up an organisation. Choose I teach on the welcome page first.");
  }
  const timezone = input.timezone ?? "Africa/Johannesburg";
  if (!isTimeZone(timezone)) throw new BillingError("FORBIDDEN", "Unknown time zone");
  const name = (input.name?.trim() || placeholderName(user.name, input.kind)).slice(0, 80);
  const owned = await prisma.membership.count({ where: { userId: user.id, role: "OWNER", status: "ACTIVE" } });
  if (owned >= MAX_OWNED_WORKSPACES) throw new BillingError("FORBIDDEN", `You can own up to ${MAX_OWNED_WORKSPACES} workspaces`);
  const config = await getBillingConfig();
  const billing = isBillingEnabled();
  const trial = !billing || (input.trial ?? true);
  const trialEndsAt = !billing ? null : trial ? new Date(now.getTime() + config.trialDays * DAY) : now;

  return prisma.$transaction(async (tx) => {
    const ws = await tx.workspace.create({
      data: { kind: input.kind, name, slug: slugFor(name), timezone, billingState: trial ? "TRIAL" : "READ_ONLY", trialEndsAt },
      select: { id: true, slug: true, name: true, kind: true, trialEndsAt: true },
    });
    const m = await tx.membership.create({ data: { workspaceId: ws.id, userId: user.id, role: "OWNER" }, select: { id: true } });
    await tx.subscription.create({
      data: { workspaceId: ws.id, billingEmail: user.email, ...(trial ? {} : { readOnlySince: now, deleteAfter: addCalendarMonths(now, 2) }) },
    });
    const caps = billing ? TRIAL_CAPS : [...TRIAL_CAPS, { meter: "AI_SPEND_CENTS" as const, limitQuantity: FREE_AI_SPEND_CENTS }];
    if (trial) await tx.usageCap.createMany({ data: caps.map((c) => ({ workspaceId: ws.id, meter: c.meter, limitQuantity: c.limitQuantity, source: "TRIAL" as const })) });
    await tx.auditLog.create({
      data: { workspaceId: ws.id, actorUserId: user.id, action: "workspace.create", targetType: "Workspace", targetId: ws.id, data: { kind: input.kind, membershipId: m.id, trial } },
    });
    return { workspaceId: ws.id, slug: ws.slug, name: ws.name, kind: ws.kind, trial, trialEndsAt: trial ? (ws.trialEndsAt?.toISOString() ?? null) : null };
  }, { timeout: 30_000 });
}

/**
 * Onboarding steps 1 and 2 and workspace settings: the name, time zone,
 * web address (slug: checkSlug, unique) and subjects (normalizeSubjects).
 */
export async function updateWorkspaceProfileFor(actorUserId: string, workspaceId: string, input: { name?: string; timezone?: string; slug?: string; subjects?: string[] }) {
  const data: { name?: string; timezone?: string; slug?: string; subjects?: string[] } = {};
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length < 2 || name.length > 80) throw new BillingError("FORBIDDEN", "Names are 2 to 80 characters");
    data.name = name;
  }
  if (input.timezone !== undefined) {
    if (!isTimeZone(input.timezone)) throw new BillingError("FORBIDDEN", "Unknown time zone");
    data.timezone = input.timezone;
  }
  if (input.slug !== undefined) {
    const r = checkSlug(input.slug);
    if (!r.ok) throw new BillingError("FORBIDDEN", r.message);
    data.slug = r.slug;
  }
  if (input.subjects !== undefined) {
    const subjects = normalizeSubjects(input.subjects);
    if (!subjects) throw new BillingError("FORBIDDEN", `Up to ${MAX_SUBJECTS} subjects, each up to ${MAX_SUBJECT_LENGTH} characters`);
    data.subjects = subjects;
  }
  try {
    return await prisma.$transaction(async (tx) => {
      if (data.slug) {
        const taken = await tx.workspace.findFirst({ where: { slug: { equals: data.slug, mode: "insensitive" }, id: { not: workspaceId } }, select: { id: true } });
        if (taken) throw new BillingError("CODE_USED", "That web address is taken. Choose another.");
      }
      const ws = await tx.workspace.update({ where: { id: workspaceId }, data, select: { id: true, name: true, timezone: true, slug: true, subjects: true } });
      await tx.auditLog.create({ data: { workspaceId, actorUserId, action: "workspace.profile", targetType: "Workspace", targetId: workspaceId, data } });
      return ws;
    }, { timeout: 30_000 });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new BillingError("CODE_USED", "That web address is taken. Choose another.");
    throw e;
  }
}

/**
 * The home page's "Finish setting up" list (a/ux/01, section 4): which
 * steps are done, and whether someone hid it. `payouts` is "not-mine" for
 * someone who can't connect payouts.
 */
export async function onboardingFor(workspaceId: string, viewer: { userName: string; canConnectPayouts: boolean }) {
  const ws = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true, kind: true, subjects: true, onboardingDismissedAt: true, billingState: true } });
  const [courses, students, payout] = await Promise.all([
    prisma.course.count({ where: { workspaceId } }),
    prisma.learner.count({ where: { workspaceId, status: "ACTIVE" } }),
    viewer.canConnectPayouts ? prisma.payoutAccount.findFirst({ where: { workspaceId, status: { not: "DISABLED" } }, select: { id: true } }) : Promise.resolve(null),
  ]);
  const steps = {
    business: ws.name !== placeholderName(viewer.userName, ws.kind),
    subjects: ws.subjects.length > 0,
    course: courses > 0,
    students: students > 0,
    payouts: !viewer.canConnectPayouts ? ("not-mine" as const) : payout ? ("done" as const) : ("todo" as const),
  };
  const allDone = steps.business && steps.subjects && steps.course && steps.students && steps.payouts !== "todo";
  return { workspaceId, billingState: ws.billingState, dismissedAt: ws.onboardingDismissedAt?.toISOString() ?? null, steps, allDone };
}

/** Hides (or shows again) the setup list for everyone in the workspace. */
export async function dismissOnboardingFor(actorUserId: string, workspaceId: string, dismissed: boolean, now: Date = new Date()) {
  const at = dismissed ? now : null;
  await prisma.$transaction([
    prisma.workspace.update({ where: { id: workspaceId }, data: { onboardingDismissedAt: at } }),
    prisma.auditLog.create({ data: { workspaceId, actorUserId, action: dismissed ? "workspace.onboarding.dismiss" : "workspace.onboarding.show", targetType: "Workspace", targetId: workspaceId, data: {} } }),
  ]);
  return { dismissedAt: at?.toISOString() ?? null };
}
