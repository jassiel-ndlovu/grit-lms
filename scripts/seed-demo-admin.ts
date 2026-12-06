/**
 * The Nexa admin console part of the demo (scripts/seed-demo.ts runs it):
 * Nexa staff, more workspaces in every billing state, a year of platform
 * invoices (so revenue, churn and aging have a shape), discount redemptions,
 * credit notes, a closed month, reconciliation mismatches, feature
 * switches, announcements, sign-in trouble and blocked IPs, data requests,
 * legal holds, a Nexa support queue, saved replies, job runs, webhook
 * deliveries, payment provider events, platform enquiries and approvals.
 *
 * Owns the same rows as the rest of the demo (users `demo.*@example.test`,
 * workspaces `demo-*`), plus global rows it marks: references and keys that
 * start with `demo-`, codes that start with `DEMO`, rows created by a demo
 * user, and job runs whose result has `demo: true`. `wipeAdmin` removes them.
 *
 * Global settings it changes on Preview and doesn't put back: the platform
 * VAT details (BillingConfig) and the rollout of the advanced-analytics
 * switch (Brightside is kept on with an override).
 */

import { createHash, randomBytes } from "node:crypto";

import type { Prisma, PrismaClient } from "../src/generated/prisma";

const DOMAIN = "@example.test";
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date();
const at = (days: number, hour?: number, minute = 0) => {
  const d = new Date(NOW.getTime() + days * DAY);
  if (hour !== undefined) d.setUTCHours(hour - 2, minute, 0, 0);
  return d;
};
const dateOnly = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
/** "YYYY-MM" in Johannesburg time, `back` months ago. */
const monthKey = (back: number) => {
  const j = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);
  const d = new Date(Date.UTC(j.getUTCFullYear(), j.getUTCMonth() - back, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const sha = (s: string) => createHash("sha256").update(s.trim().toLowerCase()).digest("hex");
const json = (v: unknown) => v as Prisma.InputJsonValue;

type User = { id: string; name: string; email: string };
type Person = (key: string, name: string, role: "TUTOR" | "STUDENT" | "PARENT" | "ADMIN", note: string) => Promise<User>;

export type AdminRefs = {
  person: Person;
  brightside: { id: string; seats: number; periodStart: Date };
  P: Record<"owner" | "admin" | "refilwe" | "sipho" | "grace" | "mpho" | "lerato" | "zanele" | "pieter", User>;
};

/* ------------------------------------------------------------------------- */
/* Wipe                                                                       */
/* ------------------------------------------------------------------------- */

/** The admin rows that aren't under a demo workspace or user. Runs before the main wipe. */
export async function wipeAdmin(prisma: PrismaClient) {
  const users = (await prisma.user.findMany({ where: { email: { startsWith: "demo.", endsWith: DOMAIN } }, select: { id: true } })).map((u) => u.id);
  const ws = (await prisma.workspace.findMany({ where: { slug: { startsWith: "demo-" } }, select: { id: true } })).map((w) => w.id);
  const mine = { in: users };
  await prisma.adminApproval.deleteMany({ where: { OR: [{ requestedById: mine }, { workspaceId: { in: ws } }] } });
  await prisma.accountingPeriod.deleteMany({ where: { closedById: mine } });
  await prisma.reconciliationItem.deleteMany({ where: { reference: { startsWith: "demo-" } } });
  await prisma.revenueSnapshot.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.featureFlagWorkspace.deleteMany({ where: { OR: [{ workspaceId: { in: ws } }, { updatedById: mine }] } });
  await prisma.featureFlag.deleteMany({ where: { updatedById: mine } });
  await prisma.announcementDismissal.deleteMany({ where: { OR: [{ userId: mine }, { announcement: { createdById: mine } }] } });
  await prisma.announcement.deleteMany({ where: { createdById: mine } });
  await prisma.authEvent.deleteMany({ where: { OR: [{ userId: mine }, { ip: { startsWith: "203.0.113." } }, { ip: { startsWith: "198.51.100." } }] } });
  await prisma.blockedIp.deleteMany({ where: { createdById: mine } });
  await prisma.dataRequest.deleteMany({ where: { OR: [{ userId: mine }, { createdById: mine }] } });
  await prisma.legalHold.deleteMany({ where: { OR: [{ userId: mine }, { workspaceId: { in: ws } }, { createdById: mine }] } });
  await prisma.supportCannedReply.deleteMany({ where: { createdById: mine } });
  await prisma.jobRun.deleteMany({ where: { result: { path: ["demo"], equals: true } } });
  await prisma.paymentEvent.deleteMany({ where: { dedupeKey: { startsWith: "demo-" } } });
  await prisma.platformEnquiry.deleteMany({ where: { email: { startsWith: "demo.", endsWith: DOMAIN } } });
  await prisma.webhookDelivery.deleteMany({ where: { endpoint: { workspaceId: { in: ws } } } });
  await prisma.webhookEndpoint.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.aiAssistRun.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.usageRecord.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.usageCap.deleteMany({ where: { workspaceId: { in: ws } } });
  await prisma.creditNote.deleteMany({ where: { workspaceId: { in: ws } } });
  const codes = (await prisma.discountCode.findMany({ where: { code: { startsWith: "DEMO" } }, select: { id: true } })).map((c) => c.id);
  await prisma.platformInvoiceLine.updateMany({ where: { discountCodeId: { in: codes } }, data: { discountCodeId: null } });
  await prisma.redemption.deleteMany({ where: { OR: [{ discountCodeId: { in: codes } }, { workspaceId: { in: ws } }] } });
  await prisma.discountCode.deleteMany({ where: { id: { in: codes } } });
  await prisma.user.updateMany({ where: { id: mine }, data: { mergedIntoUserId: null } });
}

/* ------------------------------------------------------------------------- */
/* Seed                                                                       */
/* ------------------------------------------------------------------------- */

const UNIT = { CORE: 6900, PLUS: 11900, PRO: 17900 } as const;
type TierKey = keyof typeof UNIT;

export async function seedAdmin(prisma: PrismaClient, refs: AdminRefs) {
  const { person, P } = refs;
  const B = refs.brightside.id;

  /* Nexa staff ------------------------------------------------------------- */
  const nexa = async (key: string, name: string, role: "SUPER_ADMIN" | "FINANCE" | "SUPPORT" | "ENGINEERING", note: string) => {
    const u = await person(key, name, "ADMIN", note);
    await prisma.user.update({ where: { id: u.id }, data: { platformRole: "NEXA_ADMIN", nexaStaffRole: role } });
    return u;
  };
  const N = {
    nomvula: await nexa("nexa", "Nomvula Dube", "SUPER_ADMIN", "Nexa admin, super admin (main admin demo account)"),
    kevin: await nexa("nexa.finance", "Kevin Naidoo", "FINANCE", "Nexa admin, finance (approves money requests)"),
    sara: await nexa("nexa.support", "Sara Patel", "SUPPORT", "Nexa admin, support"),
    lebo: await nexa("nexa.engineering", "Lebo Masilo", "ENGINEERING", "Nexa admin, engineering"),
  };

  /* Accounts in trouble ---------------------------------------------------- */
  const grace2 = await person("parent.grace.old", "Grace Okafor", "PARENT", "Duplicate of Grace Okafor's account: a merge waits for approval");
  await prisma.user.update({ where: { id: grace2.id }, data: { createdAt: at(-200), emailVerified: null, emailConfirmed: false } });
  const tyler = await person("suspended", "Tyler Brooks", "PARENT", "Suspended for 14 days, and under a legal hold");
  await prisma.user.update({ where: { id: tyler.id }, data: { suspendedAt: at(-3), suspendedUntil: at(11), suspendReason: "Chargebacks on three fee payments while the bank investigates", suspendedById: N.kevin.id } });
  const leaving = await person("parent.leaving", "Anele Zungu", "PARENT", "Asked for their account to be deleted");
  await prisma.user.update({ where: { id: leaving.id }, data: { deletionRequestedAt: at(-5) } });
  const bongani = await person("student.leaver", "Bongani Khoza", "STUDENT", "Former student whose deletion is in progress (and overdue)");
  await prisma.user.update({ where: { id: bongani.id }, data: { createdAt: at(-400) } });
  const merged = await person("student.mpho.old", "Mpho Sithole", "STUDENT", "Old account already merged into Mpho's");
  await prisma.user.update({ where: { id: merged.id }, data: { mergedIntoUserId: P.mpho.id, deletedAt: at(-20), createdAt: at(-300) } });
  // Zanele typed the wrong password too often: locked for a day.
  await prisma.user.update({ where: { id: P.zanele.id }, data: { lockedUntil: at(1) } });

  /* More workspaces, in every billing state -------------------------------- */
  type Extra = {
    slug: string; name: string; kind: "ORGANISATION" | "SOLO"; owner: [string, string]; state: "ACTIVE" | "PAST_DUE" | "READ_ONLY" | "CANCELLED" | "TRIAL" | "COMPED";
    tier: TierKey; seats: number[]; endsMonthsAgo?: number; sub: Partial<Prisma.SubscriptionUncheckedCreateInput>; last?: "PAST_DUE"; dueDaysAgo?: number; dunning?: "DAY7" | "LOCKED";
    comped?: boolean; suspended?: string; created: number;
  };
  const EXTRA: Extra[] = [
    { slug: "demo-mathsmart", name: "MathSmart Academy", kind: "ORGANISATION", owner: ["owner.mathsmart", "Ruth Daniels"], state: "ACTIVE", tier: "PLUS", seats: [14, 14, 16, 18, 18, 20, 22, 24, 26, 30], sub: { status: "AUTHORISED", cardBrand: "visa", cardLast4: "4081", legalName: "MathSmart Academy CC" }, created: 310 },
    { slug: "demo-ubuntu", name: "Ubuntu Learning Centre", kind: "ORGANISATION", owner: ["owner.ubuntu", "Themba Cele"], state: "PAST_DUE", tier: "PRO", seats: [10, 12, 12, 12, 12, 12], sub: { status: "FAILED", cardBrand: "mastercard", cardLast4: "5100" }, last: "PAST_DUE", dueDaysAgo: 9, dunning: "DAY7", created: 190 },
    { slug: "demo-khanyisa", name: "Khanyisa Music School", kind: "ORGANISATION", owner: ["owner.khanyisa", "Nandi Zwane"], state: "READ_ONLY", tier: "PLUS", seats: [8, 8, 8, 8, 6], sub: { status: "FAILED", readOnlySince: at(-10) }, last: "PAST_DUE", dueDaysAgo: 40, dunning: "LOCKED", created: 170 },
    { slug: "demo-capewise", name: "CapeWise Tutors", kind: "ORGANISATION", owner: ["owner.capewise", "Liam Jacobs"], state: "CANCELLED", tier: "PLUS", seats: [12, 12, 10, 9, 9], endsMonthsAgo: 3, sub: { status: "REVOKED", cancelAtPeriodEnd: true, cancelledAt: at(-100), deleteAfter: at(20) }, created: 260 },
    { slug: "demo-thandi", name: "Thandi Mokoena Tutoring", kind: "SOLO", owner: ["owner.thandi", "Thandi Mokoena"], state: "TRIAL", tier: "CORE", seats: [], sub: { status: "NONE", trialEmailDay: 7 }, created: 9 },
    { slug: "demo-sunrise", name: "Sunrise Study Hub", kind: "ORGANISATION", owner: ["owner.sunrise", "Kagiso Molefe"], state: "ACTIVE", tier: "PRO", seats: [5, 6, 7], sub: { status: "AUTHORISED", cardBrand: "visa", cardLast4: "1881" }, suspended: "Chargeback dispute on three parent payments; paused until the bank decides", created: 95 },
    { slug: "demo-peak", name: "Peak Performance Coaching", kind: "SOLO", owner: ["owner.peak", "Megan Pretorius"], state: "COMPED", tier: "PRO", seats: [3, 3, 4, 4], sub: { status: "NONE", compedUntil: at(60) }, comped: true, created: 125 },
  ];
  const WS: Record<string, { id: string; owner: User }> = {};
  for (const x of EXTRA) {
    const owner = await person(x.owner[0], x.owner[1], "TUTOR", `Owner of ${x.name} (${x.state.toLowerCase().replace("_", " ")}${x.suspended ? ", suspended" : ""})`);
    const w = await prisma.workspace.create({
      data: {
        slug: x.slug, name: x.name, kind: x.kind, billingState: x.state, createdAt: at(-x.created),
        trialEndsAt: x.state === "TRIAL" ? at(5) : at(-x.created + 14),
        ...(x.suspended ? { suspendedAt: at(-4), suspendReason: x.suspended, suspendedById: N.kevin.id } : {}),
      },
    });
    await prisma.membership.create({ data: { workspaceId: w.id, userId: owner.id, role: "OWNER", joinedAt: at(-x.created) } });
    await prisma.tutor.create({ data: { fullName: owner.name, email: owner.email, userId: owner.id } });
    await prisma.subscription.create({ data: { workspaceId: w.id, billingEmail: owner.email, ...x.sub } as Prisma.SubscriptionUncheckedCreateInput });
    WS[x.slug] = { id: w.id, owner };
  }

  /* A year of platform invoices --------------------------------------------- */
  // One invoice every 30 days, oldest first; the newest opens with Brightside's current period.
  const start0 = refs.brightside.periodStart;
  let n = 0;
  async function history(workspaceId: string, slug: string, tier: TierKey, seats: number[], o: { endsMonthsAgo?: number; last?: "PAST_DUE"; dueDaysAgo?: number; dunning?: "DAY7" | "LOCKED"; comped?: boolean; discount?: { id: string; periods: number; bps: number } } = {}) {
    const ids: string[] = [];
    for (let i = 0; i < seats.length; i++) {
      const back = seats.length - 1 - i + (o.endsMonthsAgo ?? 0);
      const opens = new Date(start0.getTime() - back * 30 * DAY);
      const isLast = i === seats.length - 1 && !o.endsMonthsAgo;
      const pastDue = isLast && o.last === "PAST_DUE";
      const gross = seats[i] * UNIT[tier];
      const discounted = o.discount && i < o.discount.periods ? Math.round((gross * o.discount.bps) / 10000) : 0;
      const comp = o.comped ? gross : 0;
      const total = gross - discounted - comp;
      const lines: Prisma.PlatformInvoiceLineCreateWithoutInvoiceInput[] = [
        { kind: "ADVANCE", courseTitle: "All courses", tierKey: tier, description: `${seats[i]} student places on ${tier[0]}${tier.slice(1).toLowerCase()}`, quantity: seats[i], unitPriceCents: UNIT[tier], amountCents: gross },
      ];
      if (discounted) lines.push({ kind: "DISCOUNT", description: "Launch discount, 20% off", quantity: 1, unitPriceCents: -discounted, amountCents: -discounted, discountCodeId: o.discount!.id });
      if (comp) lines.push({ kind: "COMP", description: "Complimentary account (partner)", quantity: 1, unitPriceCents: -comp, amountCents: -comp });
      const inv = await prisma.platformInvoice.create({
        data: {
          number: `DEMO-NX-${slug.replace("demo-", "").toUpperCase()}-${String(++n).padStart(3, "0")}`, workspaceId, opensPeriodStart: opens,
          status: pastDue ? "PAST_DUE" : "PAID", subtotalCents: gross, discountCents: discounted + comp, totalCents: total,
          issuedAt: opens, dueAt: pastDue ? at(-(o.dueDaysAgo ?? 3)) : opens,
          ...(pastDue
            ? { attemptCount: o.dunning === "LOCKED" ? 4 : 3, nextAttemptAt: o.dunning === "LOCKED" ? null : at(1), dunningStage: o.dunning ?? "DAY3" }
            : { paidAt: opens, paidVia: o.comped ? "COMPED" as const : "CARD" as const }),
          lines: { create: lines },
        },
      });
      ids.push(inv.id);
    }
    return ids;
  }
  // Brightside grew from 8 to today's seats; the current invoice is already in the main seed.
  const growth = Array.from({ length: 11 }, (_, i) => Math.max(4, Math.round(8 + ((refs.brightside.seats - 8) * i) / 11)));
  await history(B, "demo-brightside", "PRO", growth, { endsMonthsAgo: 1 });

  /* Discount codes and redemptions ------------------------------------------ */
  const launch = await prisma.discountCode.create({
    data: { code: "DEMOLAUNCH20", description: "Launch offer: 20% off the first three months", kind: "PERCENT", percentBps: 2000, scope: "WORKSPACE_BILL", startsAt: at(-330), endsAt: at(30), maxRedemptions: 50, redemptionCount: 2, durationPeriods: 3, createdByUserId: N.kevin.id, createdAt: at(-330) },
  });
  await prisma.discountCode.create({
    data: { code: "DEMOPROUPGRADE", description: "R500 off the first month after moving up to Pro", kind: "FIXED", amountCents: 50000, scope: "TIER", scopeTierKey: "PRO", startsAt: at(-60), maxRedemptions: 10, redemptionCount: 1, durationPeriods: 1, maxPerWorkspace: 1, createdByUserId: N.kevin.id, createdAt: at(-60) },
  });
  await prisma.discountCode.create({
    data: { code: "DEMOWINTER", description: "Winter school special (ended)", kind: "PERCENT", percentBps: 1500, scope: "WORKSPACE_BILL", startsAt: at(-180), endsAt: at(-120), active: false, durationPeriods: 1, createdByUserId: N.nomvula.id, createdAt: at(-185) },
  });
  await prisma.discountCode.create({
    data: { code: "DEMOPARTNERS", description: "Partner schools only: 10% off Plus", kind: "PERCENT", percentBps: 1000, scope: "TIER", scopeTierKey: "PLUS", startsAt: at(-30), workspaceIds: [], createdByUserId: N.nomvula.id, createdAt: at(-30) },
  });

  for (const x of EXTRA) {
    if (!x.seats.length) continue;
    const disc = x.slug === "demo-mathsmart" ? { id: launch.id, periods: 3, bps: 2000 } : undefined;
    await history(WS[x.slug].id, x.slug, x.tier, x.seats, { endsMonthsAgo: x.endsMonthsAgo, last: x.last, dueDaysAgo: x.dueDaysAgo, dunning: x.dunning, comped: x.comped, discount: disc });
  }
  await prisma.redemption.createMany({ data: [
    { discountCodeId: launch.id, redeemerKey: `ws:${WS["demo-mathsmart"].id}`, workspaceId: WS["demo-mathsmart"].id, redeemedAt: at(-300), periodsApplied: 3, exhaustedAt: at(-240) },
    { discountCodeId: launch.id, redeemerKey: `ws:${WS["demo-sunrise"].id}`, workspaceId: WS["demo-sunrise"].id, redeemedAt: at(-90), periodsApplied: 2 },
  ] });

  /* Credit notes ------------------------------------------------------------- */
  await prisma.creditNote.createMany({ data: [
    { workspaceId: WS["demo-ubuntu"].id, amountCents: 50000, reason: "Two days of downtime during their exam week", status: "OPEN", createdByUserId: N.kevin.id, createdAt: at(-6) },
    { workspaceId: WS["demo-mathsmart"].id, amountCents: 23800, reason: "Charged for two learners who left before the period started", status: "APPLIED", createdByUserId: N.kevin.id, createdAt: at(-45) },
    { workspaceId: B, amountCents: 17900, reason: "Duplicate seat for Lerato in two branches", status: "VOID", createdByUserId: N.sara.id, createdAt: at(-70) },
  ] });

  /* Closed months, tax --------------------------------------------------------- */
  await prisma.accountingPeriod.createMany({ data: [
    { month: monthKey(4), closedAt: at(-95), closedById: N.kevin.id },
    { month: monthKey(3), closedAt: at(-65), closedById: N.kevin.id },
    { month: monthKey(2), closedAt: at(-35), closedById: N.kevin.id, reopenedAt: at(-20), reopenedById: N.nomvula.id, reopenReason: "Credit note for MathSmart was raised against the wrong month" },
  ], skipDuplicates: true });
  await prisma.billingConfig.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", vatRegistered: true, vatNumber: "4999999999", vatEffectiveFrom: dateOnly(at(-30)), legalName: "Nexa LMS (Pty) Ltd", address: "1 Example Street, Rosebank, Johannesburg, 2196" },
    update: { vatRegistered: true, vatNumber: "4999999999", vatEffectiveFrom: dateOnly(at(-30)), legalName: "Nexa LMS (Pty) Ltd", address: "1 Example Street, Rosebank, Johannesburg, 2196" },
  });
  await prisma.subscription.update({ where: { workspaceId: B }, data: { customerVatNumber: "4888888888", billingAddress: "12 Demo Avenue, Rosebank, Johannesburg, 2196" } });

  /* Refunds and settlement checks ------------------------------------------- */
  const mphoPay = await prisma.payment.findFirst({ where: { workspaceId: B, payerUserId: P.mpho.id, status: "SUCCEEDED" }, orderBy: { amountCents: "desc" } });
  const siphoPay = await prisma.payment.findFirst({ where: { workspaceId: B, payerUserId: P.sipho.id, status: "SUCCEEDED" }, orderBy: { paidAt: "asc" } });
  if (mphoPay) {
    const r = await prisma.refund.create({ data: { paymentId: mphoPay.id, amountCents: 20000, reason: "Missed two music lessons when the tutor was ill", status: "PROCESSED", providerRefundId: "demo-rfnd-1", requestedByUserId: P.owner.id, createdAt: at(-8), processedAt: at(-7) } });
    await prisma.payment.update({ where: { id: mphoPay.id }, data: { status: "PARTIALLY_REFUNDED" } });
    await prisma.reconciliationItem.create({ data: { day: dateOnly(at(-6)), kind: "REFUND_MISMATCH", reference: `demo-${mphoPay.reference}`, paymentId: mphoPay.id, refundId: r.id, localCents: 20000, providerCents: 20000, detail: json({ note: "The provider settled the refund a day later than we recorded it." }), status: "RESOLVED", resolvedById: N.kevin.id, resolvedAt: at(-5), resolutionNote: "Timing only: both sides agree on the amount." } });
  }
  await prisma.reconciliationItem.createMany({ data: [
    { day: dateOnly(at(-2)), kind: "AMOUNT_MISMATCH", reference: `demo-${siphoPay?.reference ?? "chk-x"}`, paymentId: siphoPay?.id ?? null, localCents: siphoPay?.amountCents ?? 250000, providerCents: (siphoPay?.amountCents ?? 250000) - 5000, detail: json({ note: "The provider settled R50 less than the payment." }) },
    { day: dateOnly(at(-2)), kind: "MISSING_LOCAL", reference: "demo-psk-7Q2X9", providerCents: 95000, detail: json({ note: "A settled card payment with no matching payment here.", channel: "card" }) },
    { day: dateOnly(at(-1)), kind: "FEE_MISMATCH", reference: "demo-psk-fee-14", localCents: 2900, providerCents: 3480, detail: json({ note: "The provider charged the international card rate." }) },
    { day: dateOnly(at(-1)), kind: "MISSING_PROVIDER", reference: "demo-chk-pending-3", localCents: 80000, detail: json({ note: "Marked paid here, but the provider has no settlement for it." }) },
  ] });

  /* Payment provider events --------------------------------------------------- */
  await prisma.paymentEvent.createMany({ data: [
    { provider: "PAYSTACK", dedupeKey: "demo-evt-1", type: "charge.success", reference: siphoPay?.reference ?? "demo-chk-x", payload: json({ demo: true, event: "charge.success" }), status: "PROCESSED", attempts: 1, receivedAt: at(-3), processedAt: at(-3) },
    { provider: "PAYSTACK", dedupeKey: "demo-evt-2", type: "refund.processed", reference: "demo-rfnd-1", payload: json({ demo: true, event: "refund.processed" }), status: "PROCESSED", attempts: 1, receivedAt: at(-7), processedAt: at(-7) },
    { provider: "PAYSTACK", dedupeKey: "demo-evt-3", type: "charge.success", reference: "demo-psk-7Q2X9", payload: json({ demo: true, event: "charge.success" }), status: "FAILED", attempts: 3, error: "No payment with this reference", receivedAt: at(-2) },
    { provider: "PAYSTACK", dedupeKey: "demo-evt-4", type: "subscription.create", payload: json({ demo: true, event: "subscription.create" }), status: "IGNORED", attempts: 1, receivedAt: at(-1), processedAt: at(-1) },
    { provider: "PAYSTACK", dedupeKey: "demo-evt-5", type: "charge.failed", reference: "demo-ubuntu-renewal", payload: json({ demo: true, event: "charge.failed", gateway_response: "Insufficient funds" }), status: "PROCESSED", attempts: 1, receivedAt: at(-9), processedAt: at(-9) },
  ] });

  /* Feature switches and caps ------------------------------------------------ */
  await prisma.featureFlag.createMany({ data: [
    { key: "advanced-analytics", rolloutBps: 5000, note: "Rolling out item analysis to half of Plus and Pro workspaces", updatedById: N.lebo.id },
    { key: "code-plagiarism", killed: true, rolloutBps: 0, note: "Similarity checks paused while the service is replaced", updatedById: N.lebo.id },
  ], skipDuplicates: true });
  await prisma.featureFlagWorkspace.createMany({ data: [
    { key: "advanced-analytics", workspaceId: B, enabled: true, reason: "Pilot school for item analysis", updatedById: N.lebo.id },
    { key: "ai-assist", workspaceId: WS["demo-ubuntu"].id, enabled: false, reason: "Paused while the account is overdue", updatedById: N.kevin.id },
    { key: "study-assistant", workspaceId: WS["demo-thandi"].id, enabled: true, reason: "Trying the study assistant during the trial", updatedById: N.sara.id },
  ] });
  await prisma.usageCap.createMany({ data: [
    { workspaceId: B, meter: "AI_MARKS", limitQuantity: 600, hardStop: false, source: "ADMIN", until: at(30), notifiedLevel: 80, notifiedPeriodStart: refs.brightside.periodStart },
    { workspaceId: WS["demo-mathsmart"].id, meter: "STORAGE_MB", limitQuantity: 5120, hardStop: true, source: "ADMIN" },
    { workspaceId: WS["demo-ubuntu"].id, meter: "AI_MARKS", limitQuantity: 0, hardStop: true, source: "ADMIN" },
  ], skipDuplicates: true });

  /* AI usage: assist runs and marking over the last month ----------------------- */
  const features = ["QUESTIONS", "OUTLINE", "TIDY", "FEEDBACK", "REPORT_COMMENTS"] as const;
  const runs: Prisma.AiAssistRunCreateManyInput[] = [];
  const spenders: Array<[string, string, number, string]> = [[B, P.pieter.id, 3, "PRO"], [WS["demo-mathsmart"].id, WS["demo-mathsmart"].owner.id, 2, "PLUS"], [WS["demo-sunrise"].id, WS["demo-sunrise"].owner.id, 1, "PRO"]];
  for (const [workspaceId, userId, perDay, tier] of spenders) {
    for (let d = 0; d < 28; d++) {
      for (let k = 0; k < perDay; k++) {
        const f = features[(d + k) % features.length];
        const big = f === "OUTLINE" || f === "QUESTIONS";
        const input = big ? 6000 + ((d * 137) % 3000) : 1500 + ((d * 59) % 800);
        const output = big ? 2500 + ((d * 71) % 1200) : 400 + ((d * 31) % 300);
        const model = big ? "claude-sonnet-5-5" : "claude-haiku-5-5";
        const micro = big ? input * 3 + output * 15 : input + output * 5;
        runs.push({ workspaceId, userId, feature: f, status: d === 4 && k === 0 ? "FAILED" : "OK", tier, model, inputTokens: input, outputTokens: output, costMicroUsd: micro, credits: big ? 3 : 1, createdAt: at(-d, 9 + k * 3) });
      }
    }
  }
  await prisma.aiAssistRun.createMany({ data: runs });
  await prisma.usageRecord.createMany({ data: Array.from({ length: 28 }, (_, d) => ({ workspaceId: B, meter: "AI_MARKS" as const, day: dateOnly(at(-d)), quantity: 6 + ((d * 7) % 9), providerCostMilliCents: (6 + ((d * 7) % 9)) * 4200, source: "NIGHTLY" as const })) });

  /* Announcements ------------------------------------------------------------- */
  const demoWs = [B, ...Object.values(WS).map((w) => w.id)];
  const live = await prisma.announcement.create({ data: { kind: "INFO", title: "Leaderboards are here", body: "Every Pro course can now run a leaderboard. Switch one on from the course page.", linkUrl: "/dashboard/leaderboards", startsAt: at(-2), endsAt: at(12), personas: ["staff"], workspaceIds: demoWs, createdById: N.sara.id, createdAt: at(-3) } });
  await prisma.announcement.create({ data: { kind: "MAINTENANCE", title: "Planned maintenance on Sunday night", body: "Nexa will be unavailable for up to an hour from 02:00 on Sunday while we upgrade the database.", startsAt: at(2), endsAt: at(5), dismissible: false, workspaceIds: demoWs, createdById: N.lebo.id, createdAt: at(-1) } });
  await prisma.announcement.create({ data: { kind: "WARNING", title: "Card payments are delayed", body: "Some card payments are taking longer than usual to show as paid. Nothing needs to be done.", startsAt: at(-20), endsAt: at(-18), workspaceIds: demoWs, createdById: N.kevin.id, createdAt: at(-20) } });
  await prisma.announcement.create({ data: { kind: "INFO", title: "Holiday hours for support", body: "Support replies may take an extra day over the school holidays.", startsAt: at(-40), endsAt: at(-10), personas: ["guardian", "learner"], workspaceIds: demoWs, createdById: N.sara.id, archivedAt: at(-12), createdAt: at(-41) } });
  await prisma.announcementDismissal.create({ data: { announcementId: live.id, userId: P.pieter.id, dismissedAt: at(-1) } });

  /* Sign-in trouble ------------------------------------------------------------ */
  const ev: Prisma.AuthEventCreateManyInput[] = [];
  const okUsers = [P.owner, P.admin, P.pieter, P.lerato, P.sipho, P.grace, N.nomvula, N.kevin];
  for (let d = 0; d < 14; d++) okUsers.forEach((u, i) => { if ((d + i) % 2 === 0) ev.push({ kind: "SIGN_IN_OK", userId: u.id, ip: `203.0.113.${10 + i}`, userAgent: "Mozilla/5.0 (demo)", createdAt: at(-d, 8 + i) }); });
  for (let k = 0; k < 6; k++) ev.push({ kind: "SIGN_IN_FAILED", userId: P.zanele.id, identifierHash: sha(P.zanele.email), ip: "203.0.113.45", userAgent: "Mozilla/5.0 (demo)", createdAt: at(0, 7, k * 2) });
  ev.push({ kind: "LOCKED", userId: P.zanele.id, identifierHash: sha(P.zanele.email), ip: "203.0.113.45", createdAt: at(0, 7, 12) });
  for (let k = 0; k < 25; k++) ev.push({ kind: "SIGN_IN_FAILED", identifierHash: sha(`demo.guess${k}${DOMAIN}`), ip: `198.51.100.${20 + (k % 5)}`, userAgent: "python-requests/2.32", createdAt: at(-1, 3, k * 2) });
  for (let k = 0; k < 8; k++) ev.push({ kind: "BLOCKED_IP", ip: `198.51.100.${20 + (k % 5)}`, userAgent: "python-requests/2.32", createdAt: at(-1, 5, k * 5) });
  for (let k = 0; k < 5; k++) ev.push({ kind: "SIGN_UP", ip: "203.0.113.77", userAgent: "Mozilla/5.0 (demo)", createdAt: at(-k * 2, 12) });
  await prisma.authEvent.createMany({ data: ev });
  await prisma.blockedIp.createMany({ data: [
    { cidr: "198.51.100.0/24", reason: "Password guessing against parent accounts, 25 tries in an hour", expiresAt: at(6), createdById: N.lebo.id, createdAt: at(-1) },
    { cidr: "203.0.113.200/32", reason: "Sign-up spam (40 accounts in a day)", createdById: N.sara.id, createdAt: at(-30), removedAt: at(-23) },
  ] });

  /* Privacy: data requests, legal holds ---------------------------------------- */
  await prisma.dataRequest.createMany({ data: [
    { kind: "EXPORT", userId: P.sipho.id, via: "SELF", status: "RECEIVED", receivedAt: at(-1), dueAt: at(29) },
    { kind: "EXPORT", userId: P.grace.id, via: "SUPPORT", status: "DONE", receivedAt: at(-21), dueAt: at(9), assignedToId: N.sara.id, verifiedAt: at(-20), verifiedById: N.sara.id, verifiedHow: "Signed in, and confirmed by email", completedAt: at(-18), completion: json({ demo: true, files: ["account.json", "children.json", "fees.csv"], bytes: 48213 }), createdById: N.sara.id },
    { kind: "DELETION", userId: leaving.id, via: "EMAIL", status: "VERIFYING", receivedAt: at(-5), dueAt: at(25), assignedToId: N.sara.id, createdById: N.sara.id },
    { kind: "DELETION", userId: bongani.id, via: "SUPPORT", status: "IN_PROGRESS", receivedAt: at(-33), dueAt: at(-3), assignedToId: N.sara.id, verifiedAt: at(-30), verifiedById: N.sara.id, verifiedHow: "Parent confirmed on a call", createdById: N.sara.id },
    { kind: "DELETION", userId: tyler.id, via: "SELF", status: "REFUSED", receivedAt: at(-4), dueAt: at(26), refusedReason: "The account is under a legal hold while chargebacks are investigated; we'll delete it once the hold is released.", createdById: N.kevin.id },
  ] });
  await prisma.legalHold.createMany({ data: [
    { userId: tyler.id, reason: "Chargebacks on three fee payments: keep the account and payment history until the bank decides", createdById: N.kevin.id, createdAt: at(-4) },
    { workspaceId: WS["demo-sunrise"].id, reason: "Chargeback dispute on parent payments", createdById: N.kevin.id, createdAt: at(-4) },
    { workspaceId: WS["demo-capewise"].id, reason: "Fee dispute with a parent", createdById: N.nomvula.id, createdAt: at(-120), releasedAt: at(-60), releasedById: N.nomvula.id, releaseReason: "Settled between the school and the parent" },
  ] });

  /* Nexa support queue ---------------------------------------------------------- */
  const q = async (o: { from: User; ws: string; topic: "ACCOUNT" | "PAYMENTS" | "SUBSCRIPTION" | "APP" | "OTHER"; kind: "QUESTION" | "PROBLEM" | "FEEDBACK"; subject: string; status: "OPEN" | "ANSWERED" | "CLOSED"; days: number; assigned?: User; replyHours?: number; helpful?: boolean; msgs: Array<[User, boolean, string, boolean?]> }) => {
    const created = at(-o.days);
    const row = await prisma.supportQuery.create({
      data: {
        kind: o.kind, topic: o.topic, route: "NEXA", workspaceId: o.ws, requesterUserId: o.from.id, requesterName: o.from.name, requesterEmail: o.from.email, requesterPersona: "staff",
        subject: o.subject, status: o.status, createdAt: created, lastActivityAt: o.msgs.length > 1 ? new Date(created.getTime() + (o.replyHours ?? 1) * 3600_000) : created,
        assignedToId: o.assigned?.id ?? null, firstStaffReplyAt: o.replyHours !== undefined ? new Date(created.getTime() + o.replyHours * 3600_000) : null,
        closedAt: o.status === "CLOSED" ? at(-o.days + 1) : null, helpful: o.helpful ?? null, staffReadAt: o.assigned ? at(-o.days + 0.1) : null,
      },
    });
    let t = created.getTime();
    for (const [author, staff, body, internal] of o.msgs) {
      await prisma.supportMessage.create({ data: { queryId: row.id, authorUserId: author.id, authorName: author.name, fromStaff: staff, internal: internal ?? false, body, createdAt: new Date(t) } });
      t += (o.replyHours ?? 1) * 3600_000;
    }
  };
  const ms = WS["demo-mathsmart"], ub = WS["demo-ubuntu"], kh = WS["demo-khanyisa"], cw = WS["demo-capewise"];
  await q({ from: ms.owner, ws: ms.id, topic: "SUBSCRIPTION", kind: "PROBLEM", subject: "This month's invoice has 32 places, we only have 30 learners", status: "OPEN", days: 0.2, msgs: [[ms.owner, false, "Our invoice charges for 32 places but only 30 learners are enrolled. Can you check?"]] });
  await q({ from: ub.owner, ws: ub.id, topic: "PAYMENTS", kind: "PROBLEM", subject: "Card declined after we updated our details", status: "OPEN", days: 3, msgs: [[ub.owner, false, "We changed our bank card last week and now the payment keeps failing. Our account says it's overdue."]] });
  await q({ from: ub.owner, ws: ub.id, topic: "ACCOUNT", kind: "QUESTION", subject: "How do we add a second branch?", status: "OPEN", days: 1.5, assigned: N.sara, replyHours: 2, msgs: [
    [ub.owner, false, "We're opening a second centre in Durban. How do we add it?"],
    [N.sara, true, "Their plan includes branches; walking them through it.", true],
    [N.sara, true, "Hi Themba, go to Settings, then Branches, and choose Add branch. I'll stay on this until it's working."],
  ] });
  await q({ from: kh.owner, ws: kh.id, topic: "PAYMENTS", kind: "QUESTION", subject: "Can parents get refunds through Nexa?", status: "ANSWERED", days: 6, assigned: N.kevin, replyHours: 3, msgs: [
    [kh.owner, false, "A parent wants a refund for a cancelled lesson pack. Can we do that in Nexa?"],
    [N.kevin, true, "Yes: open the invoice, choose Refund, and pick the amount. The money goes back to the parent's card within 5 to 10 working days."],
  ] });
  await q({ from: cw.owner, ws: cw.id, topic: "SUBSCRIPTION", kind: "FEEDBACK", subject: "Why we're cancelling", status: "CLOSED", days: 100, assigned: N.sara, replyHours: 5, helpful: true, msgs: [
    [cw.owner, false, "We're merging with another centre that uses its own system. Thanks for everything."],
    [N.sara, true, "Thanks for letting us know, Liam. Your data stays available to export until your account is removed."],
  ] });
  await q({ from: P.owner, ws: B, topic: "APP", kind: "FEEDBACK", subject: "Love the new leaderboards", status: "ANSWERED", days: 2, assigned: N.sara, replyHours: 0.5, msgs: [
    [P.owner, false, "Our students are loving the leaderboards. Could parents see the full board too?"],
    [N.sara, true, "Thank you! Parents see their own child's place for now; I've passed the idea to the product team."],
  ] });
  await prisma.supportCannedReply.createMany({ data: [
    { title: "Card declined", topic: "PAYMENTS", body: "Hi, sorry about the trouble. Card payments usually fail when the bank blocks an online or recurring payment. Please ask your bank to allow it, then update your card under Settings, then Billing. We'll retry straight away.", createdById: N.kevin.id },
    { title: "Adding a branch", topic: "ACCOUNT", body: "Go to Settings, then Branches, and choose Add branch. You can move staff and courses into it afterwards.", createdById: N.sara.id },
    { title: "Exporting your data", topic: "ACCOUNT", body: "You can download everything we hold about your account from Settings, then Privacy. We'll email you when the file is ready.", createdById: N.sara.id },
    { title: "How seats are counted", topic: "SUBSCRIPTION", body: "Each learner in each course is one place for the period. Learners who leave before the period starts aren't charged; if you were, we'll credit you.", createdById: N.kevin.id },
    { title: "Old: refunds by EFT", topic: "PAYMENTS", body: "Refunds are paid by EFT within 14 days.", createdById: N.kevin.id, archivedAt: at(-30) },
  ] });

  /* Platform enquiries ------------------------------------------------------------ */
  await prisma.platformEnquiry.createMany({ data: [
    { kind: "TEAM", name: "Ayesha Khan", email: `demo.enquiry.ayesha${DOMAIN}`, phone: "+27 82 000 0001", organisation: "Bright Minds College", students: 240, message: "We're a college with four campuses looking to move off spreadsheets. Can we see a demo?", source: "pricing", status: "NEW", ipHash: sha("demo-1"), createdAt: at(-0.5) },
    { kind: "ACCESS", name: "Sizwe Ntuli", email: `demo.enquiry.sizwe${DOMAIN}`, message: "I'm a private maths tutor. Is there a plan for one person?", source: "home", status: "CONTACTED", note: "Pointed to the solo trial.", ipHash: sha("demo-2"), createdAt: at(-4), handledAt: at(-3) },
    { kind: "TEAM", name: "Carla du Toit", email: `demo.enquiry.carla${DOMAIN}`, organisation: "Stellenbosch Study Centre", students: 60, message: "Do you integrate with our accounting software?", source: "features", status: "CLOSED", note: "Not yet; they'll revisit next year.", ipHash: sha("demo-3"), createdAt: at(-25), handledAt: at(-22) },
    { kind: "OTHER", name: "Cheap SEO", email: `demo.enquiry.seo${DOMAIN}`, message: "We can get you to the top of search results!!!", status: "SPAM", ipHash: sha("demo-4"), createdAt: at(-2), handledAt: at(-2) },
  ] });

  /* Operations: jobs, emails, webhooks ----------------------------------------- */
  const jobs: Prisma.JobRunCreateManyInput[] = [];
  const jobList: Array<[string, string, number]> = [["billing", "qstash", 60], ["payments-reconcile", "qstash", 1440], ["fees-daily", "qstash", 1440], ["notifications", "qstash", 15], ["housekeeping", "bearer", 1440], ["students", "qstash", 1440], ["auto-submit", "qstash", 5]];
  for (const [job, trigger, every] of jobList) {
    const count = Math.min(12, Math.floor((7 * 1440) / every));
    for (let i = 0; i < count; i++) {
      const startedAt = new Date(NOW.getTime() - (i * every + 3) * 60_000);
      const failed = job === "payments-reconcile" && i === 1;
      jobs.push({ job, trigger, startedAt, finishedAt: new Date(startedAt.getTime() + (1 + (i % 4)) * 1500), ok: !failed, result: json({ demo: true, processed: (i * 7) % 23 }), error: failed ? "Provider settlement report not ready yet (HTTP 425)" : null });
    }
  }
  // One still running.
  jobs.push({ job: "billing", trigger: "qstash", startedAt: new Date(NOW.getTime() - 2 * 60_000), result: json({ demo: true }) });
  await prisma.jobRun.createMany({ data: jobs });

  await prisma.outboundEmail.createMany({ data: [
    { idempotencyKey: `demo-mail-bounce-${randomBytes(4).toString("hex")}`, userId: tyler.id, toEmail: tyler.email, template: "billing:invoice", category: "billing", priority: "BILLING", data: json({ demo: true }), status: "FAILED", attempts: 5, lastError: "Mailbox does not exist (hard bounce)", createdAt: at(-2) },
    { idempotencyKey: `demo-mail-suppressed-${randomBytes(4).toString("hex")}`, userId: tyler.id, toEmail: tyler.email, template: "digest", category: "digest", priority: "DIGEST", data: json({ demo: true }), status: "SUPPRESSED", lastError: "Address is on the suppression list", createdAt: at(-1) },
    { idempotencyKey: `demo-mail-queued-${randomBytes(4).toString("hex")}`, userId: ub.owner.id, toEmail: ub.owner.email, workspaceId: ub.id, template: "dunning", category: "billing", priority: "BILLING", data: json({ demo: true }), status: "QUEUED", nextAttemptAt: at(0.02), createdAt: at(-0.01) },
    { idempotencyKey: `demo-mail-retry-${randomBytes(4).toString("hex")}`, userId: kh.owner.id, toEmail: kh.owner.email, workspaceId: kh.id, template: "dunning", category: "billing", priority: "BILLING", data: json({ demo: true }), status: "QUEUED", attempts: 2, lastError: "Rate limited by the mail service; retrying", nextAttemptAt: at(0.01), createdAt: at(-0.2) },
    { idempotencyKey: `demo-mail-sent-${randomBytes(4).toString("hex")}`, userId: ub.owner.id, toEmail: ub.owner.email, workspaceId: ub.id, template: "dunning", category: "billing", priority: "BILLING", data: json({ demo: true }), status: "SENT", attempts: 1, sentAt: at(-2), createdAt: at(-2) },
  ] });

  const hook = await prisma.webhookEndpoint.create({ data: { workspaceId: B, url: "https://hooks.example.test/brightside/nexa", description: "School office system", events: ["grade.released", "submission.created", "invoice.paid"], secretSealed: "demo-not-a-real-secret", secretPrefix: "whsec_demo", createdByUserId: P.owner.id, createdAt: at(-40), lastSuccessAt: at(-1.2), failingSince: at(-1) } });
  await prisma.webhookDelivery.createMany({ data: [
    ...Array.from({ length: 6 }, (_, i) => ({ endpointId: hook.id, event: i % 2 ? "grade.released" : "submission.created", payload: json({ demo: true, n: i }), status: "SENT" as const, attempts: 1, lastStatus: 200, createdAt: at(-2 - i * 0.5), deliveredAt: at(-2 - i * 0.5), nextAttemptAt: at(-2 - i * 0.5) })),
    { endpointId: hook.id, event: "invoice.paid", payload: json({ demo: true }), status: "FAILED", attempts: 6, lastStatus: 503, lastError: "Service Unavailable", createdAt: at(-1), nextAttemptAt: at(-0.2) },
    { endpointId: hook.id, event: "grade.released", payload: json({ demo: true }), status: "PENDING", attempts: 2, lastStatus: 500, lastError: "Internal Server Error", createdAt: at(-0.3), nextAttemptAt: at(0.05) },
  ] });

  /* Approvals ------------------------------------------------------------------ */
  const approval = (o: { action: string; input: Record<string, unknown>; changes: Array<[string, unknown, unknown]>; undoable: boolean; targetType: string; targetId: string | null; workspaceId?: string | null; by: User; reason: string; status: "PENDING" | "EXECUTED" | "REJECTED" | "EXPIRED"; days: number; decidedBy?: User; note?: string }) =>
    prisma.adminApproval.create({
      data: {
        action: o.action, input: json({ ...o.input, reason: o.reason }), targetType: o.targetType, targetId: o.targetId, workspaceId: o.workspaceId ?? null, requestedById: o.by.id, reason: o.reason, status: o.status,
        preview: json({ changes: o.changes.map(([label, before, after]) => ({ label, before, after })), undoable: o.undoable, warnings: [], needsApproval: true }),
        createdAt: at(-o.days), expiresAt: at(-o.days + 2),
        ...(o.decidedBy ? { decidedById: o.decidedBy.id, decidedAt: at(-o.days + 0.2), decisionNote: o.note ?? null } : {}),
        ...(o.status === "EXECUTED" ? { executedAt: at(-o.days + 0.2), result: json({ ok: true }) } : {}),
      },
    });
  await approval({ action: "adminMergeAccounts", input: { keepUserId: P.grace.id, mergeUserId: grace2.id, confirm: grace2.email }, changes: [["Account kept", P.grace.email, P.grace.email], ["Account merged away", grace2.email, "removed"], ["Children linked", 1, 1]], undoable: false, targetType: "User", targetId: grace2.id, by: N.sara, reason: "Grace signed up twice; she asked us to keep her newer account", status: "PENDING", days: 0.3 });
  await approval({ action: "adminDeleteNow", input: { userId: leaving.id, confirm: leaving.email }, changes: [["Account", leaving.email, "deleted"]], undoable: false, targetType: "User", targetId: leaving.id, by: N.sara, reason: "Asked by email to delete straight away rather than wait 30 days", status: "PENDING", days: 0.1 });
  await approval({ action: "adminRefundPayment", input: { paymentId: siphoPay?.id ?? "none", amountCents: 250000 }, changes: [["Refund", "R 0.00", "R 2 500.00"]], undoable: false, targetType: "Payment", targetId: siphoPay?.id ?? null, workspaceId: B, by: N.sara, reason: "Parent says they paid twice", status: "REJECTED", days: 12, decidedBy: N.kevin, note: "Only one payment reached us: the second was a declined attempt. No refund due." });
  await approval({ action: "adminTransferOwnership", input: { workspaceId: cw.id, toUserId: cw.owner.id, confirm: "demo-capewise" }, changes: [["Owner", "Former director", cw.owner.name]], undoable: true, targetType: "Workspace", targetId: cw.id, workspaceId: cw.id, by: N.sara, reason: "The previous director left the business", status: "EXECUTED", days: 140, decidedBy: N.nomvula, note: "Checked the company letter." });
  await approval({ action: "adminRefundFeeInvoice", input: { invoiceId: "none", amountCents: 600000 }, changes: [["Refund", "R 0.00", "R 6 000.00"]], undoable: false, targetType: "Invoice", targetId: null, workspaceId: WS["demo-sunrise"].id, by: N.kevin, reason: "Term fees refund requested by a parent", status: "EXPIRED", days: 9 });

  /* Admin audit trail ---------------------------------------------------------------- */
  const audit = (actor: User, action: string, targetType: string, targetId: string | null, days: number, data: Record<string, unknown>, workspaceId: string | null = null, impersonator?: User) =>
    prisma.auditLog.create({ data: { actorUserId: actor.id, impersonatorUserId: impersonator?.id ?? null, action, targetType, targetId, workspaceId, data: json(data), at: at(-days) } });
  await audit(N.kevin, "admin.user.suspend", "User", tyler.id, 3, { reason: "Chargebacks on three fee payments", until: at(11).toISOString() });
  await audit(N.kevin, "admin.workspace.suspend", "Workspace", WS["demo-sunrise"].id, 4, { reason: "Chargeback dispute" }, WS["demo-sunrise"].id);
  await audit(N.kevin, "admin.legal_hold.place", "User", tyler.id, 4, { reason: "Chargebacks under investigation" });
  await audit(N.lebo, "admin.flag.set", "FeatureFlag", "advanced-analytics", 6, { reason: "Start a 50% rollout", rolloutBps: 5000 });
  await audit(N.lebo, "admin.flag.set", "FeatureFlag", "code-plagiarism", 10, { reason: "Similarity service being replaced", killed: true });
  await audit(N.kevin, "admin.period.close", "AccountingPeriod", monthKey(3), 65, { reason: "Month-end close" });
  await audit(N.nomvula, "admin.period.reopen", "AccountingPeriod", monthKey(2), 20, { reason: "Credit note raised against the wrong month" });
  await audit(N.sara, "admin.approval.request", "AdminApproval", null, 0.3, { reason: "Merge Grace's two accounts", approvalFor: "adminMergeAccounts" });
  await audit(N.nomvula, "admin.staff.role", "User", N.sara.id, 30, { reason: "Joined the support team", role: "SUPPORT" });
  await audit(N.sara, "admin.impersonation.start", "User", P.sipho.id, 2, { reason: "Parent says the fees page is blank" });
  await audit(P.sipho, "admin.impersonation.action", "Invoice", null, 2, { path: "/dashboard/fees" }, B, N.sara);
  await audit(N.sara, "admin.impersonation.stop", "User", P.sipho.id, 1.98, {});
  await audit(N.kevin, "admin.discount.update", "DiscountCode", launch.id, 25, { reason: "Extend the launch offer by a month" });
  await audit(N.kevin, "admin.platform_invoice.issue", "PlatformInvoice", null, 9, { reason: "Renewal" }, ub.id);
  await audit(N.sara, "admin.support.assign", "SupportQuery", null, 1.4, { to: N.sara.name });
  await audit(N.lebo, "admin.ip.unblock", "BlockedIp", null, 23, { reason: "Spam stopped" });
  await audit(N.nomvula, "admin.tax.settings", "BillingConfig", "singleton", 30, { reason: "VAT registration came through" });

  return { nexaAdmins: Object.keys(N).length, workspaces: EXTRA.length + 1 };
}
