/**
 * Admin console: staff, settings, the approval queue and global search
 * (docs/revamp/contracts/admin.md 8.0, 8.1). Server only.
 */

import "server-only";

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/db";

import { iso, requireAdmin } from "./client";
import { approvalStatusNow, decodeCursor, pageLimit, pageOf, REFUND_APPROVAL_CENTS_DEFAULT, type ApprovalStatus, type Preview } from "./core";

/* ------------------------------------------------------------------------- */
/* Staff and settings                                                        */
/* ------------------------------------------------------------------------- */

export async function adminListStaff() {
  await requireAdmin();
  const rows = await prisma.user.findMany({
    where: { platformRole: "NEXA_ADMIN", deletedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true, email: true, nexaStaffRole: true, twoFactorEnabled: true, createdAt: true },
  });
  return rows.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.nexaStaffRole ?? "SUPER_ADMIN", twoFactorEnabled: u.twoFactorEnabled, createdAt: u.createdAt.toISOString(), confirmToken: u.email }));
}

export async function adminGetAdminSettings() {
  await requireAdmin();
  const s = await prisma.adminSettings.findUnique({ where: { id: "singleton" } });
  return {
    refundApprovalCents: s?.refundApprovalCents ?? REFUND_APPROVAL_CENTS_DEFAULT,
    updatedAt: iso(s?.updatedAt),
    // Read from the environment; never edited from the console.
    ipAllowListOn: !!process.env.ADMIN_IP_ALLOWLIST?.trim(),
    sessionHours: Number(process.env.ADMIN_SESSION_HOURS) || 12,
    idleMinutes: Number(process.env.ADMIN_IDLE_MINUTES) || 30,
  };
}

/* ------------------------------------------------------------------------- */
/* Approvals                                                                 */
/* ------------------------------------------------------------------------- */

export type ApprovalRow = {
  id: string; action: string; status: ApprovalStatus; targetType: string; targetId: string | null; workspaceId: string | null;
  reason: string; preview: Preview; requestedBy: { id: string; name: string }; decidedBy: { id: string; name: string } | null;
  decidedAt: string | null; decisionNote: string | null; expiresAt: string; executedAt: string | null; error: string | null; createdAt: string;
  mine: boolean;
};

export async function adminListApprovals(input: { status?: ApprovalStatus; mine?: boolean; cursor?: string; limit?: number } = {}, now: Date = new Date()) {
  const admin = await requireAdmin();
  const limit = pageLimit(input.limit);
  const c = decodeCursor(input.cursor);
  // EXPIRED is a reading of PENDING past its time, so filter on both.
  const status: Prisma.AdminApprovalWhereInput =
    input.status === "PENDING" ? { status: "PENDING", expiresAt: { gt: now } }
    : input.status === "EXPIRED" ? { OR: [{ status: "EXPIRED" }, { status: "PENDING", expiresAt: { lte: now } }] }
    : input.status ? { status: input.status } : {};
  const rows = await prisma.adminApproval.findMany({
    where: { AND: [status, input.mine ? { requestedById: admin.userId } : {}, c ? { OR: [{ createdAt: { lt: c.at } }, { createdAt: c.at, id: { lt: c.id } }] } : {}] },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
  });
  const page = pageOf(rows, limit, (r) => r.createdAt);
  const people = await prisma.user.findMany({
    where: { id: { in: [...new Set(page.rows.flatMap((r) => [r.requestedById, r.decidedById].filter((x): x is string => !!x)))] } },
    select: { id: true, name: true },
  });
  const name = new Map(people.map((p) => [p.id, p.name]));
  return {
    rows: page.rows.map((r): ApprovalRow => ({
      id: r.id, action: r.action, status: approvalStatusNow({ status: r.status as ApprovalStatus, expiresAt: r.expiresAt }, now), targetType: r.targetType, targetId: r.targetId,
      workspaceId: r.workspaceId, reason: r.reason, preview: r.preview as unknown as Preview,
      requestedBy: { id: r.requestedById, name: name.get(r.requestedById) ?? "Former user" },
      decidedBy: r.decidedById ? { id: r.decidedById, name: name.get(r.decidedById) ?? "Former user" } : null,
      decidedAt: iso(r.decidedAt), decisionNote: r.decisionNote, expiresAt: r.expiresAt.toISOString(), executedAt: iso(r.executedAt), error: r.error,
      createdAt: r.createdAt.toISOString(), mine: r.requestedById === admin.userId,
    })),
    nextCursor: page.nextCursor,
  };
}

/** Pending requests another admin could decide: for the KPI attention list and a badge. */
export async function adminPendingApprovalCount(now: Date = new Date()): Promise<number> {
  const admin = await requireAdmin();
  return prisma.adminApproval.count({ where: { status: "PENDING", expiresAt: { gt: now }, requestedById: { not: admin.userId } } });
}

/* ------------------------------------------------------------------------- */
/* Global search                                                             */
/* ------------------------------------------------------------------------- */

export type SearchKind = "user" | "workspace" | "platformInvoice" | "feeInvoice" | "payment" | "code" | "course";
export type SearchHit = { kind: SearchKind; id: string; title: string; subtitle: string; href: string };

const ALL_KINDS: SearchKind[] = ["user", "workspace", "platformInvoice", "feeInvoice", "payment", "code", "course"];

/**
 * One box for everything (contracts/admin.md 8.0): ids exactly; emails,
 * names and slugs by prefix or contains; invoice numbers, payment
 * references and codes exactly (case ignored). At most 30 hits.
 */
export async function adminSearch(input: { q: string; kinds?: SearchKind[] }): Promise<SearchHit[]> {
  await requireAdmin();
  const q = input.q.trim().slice(0, 120);
  if (q.length < 2) return [];
  const kinds = new Set(input.kinds?.length ? input.kinds : ALL_KINDS);
  const ci = { equals: q, mode: "insensitive" as const };
  const has = { contains: q, mode: "insensitive" as const };
  const take = 8;
  const [users, workspaces, platform, fees, payments, codes, courses] = await Promise.all([
    kinds.has("user")
      ? prisma.user.findMany({ where: { OR: [{ id: q }, { email: { startsWith: q, mode: "insensitive" } }, { username: ci }, { name: has }] }, take, orderBy: { createdAt: "desc" }, select: { id: true, name: true, email: true, deletedAt: true } })
      : [],
    kinds.has("workspace")
      ? prisma.workspace.findMany({ where: { OR: [{ id: q }, { slug: { startsWith: q.toLowerCase() } }, { name: has }] }, take, orderBy: { createdAt: "desc" }, select: { id: true, name: true, slug: true, billingState: true } })
      : [],
    kinds.has("platformInvoice")
      ? prisma.platformInvoice.findMany({ where: { OR: [{ id: q }, { number: ci }] }, take, select: { id: true, number: true, status: true, totalCents: true, workspace: { select: { name: true } } } })
      : [],
    kinds.has("feeInvoice")
      ? prisma.invoice.findMany({ where: { OR: [{ id: q }, { number: ci }] }, take, select: { id: true, number: true, status: true, totalCents: true, workspace: { select: { name: true } } } })
      : [],
    kinds.has("payment")
      ? prisma.payment.findMany({ where: { OR: [{ id: q }, { reference: ci }] }, take, select: { id: true, reference: true, status: true, amountCents: true, purpose: true } })
      : [],
    kinds.has("code")
      ? prisma.discountCode.findMany({ where: { OR: [{ id: q }, { code: ci }] }, take, select: { id: true, code: true, description: true, active: true } })
      : [],
    kinds.has("course")
      ? prisma.course.findMany({ where: { OR: [{ id: q }, { name: has }] }, take, orderBy: { createdAt: "desc" }, select: { id: true, name: true, workspace: { select: { id: true, name: true } } } })
      : [],
  ]);
  const rand = (c: number) => `R${(c / 100).toFixed(2)}`;
  const hits: SearchHit[] = [
    ...users.map((u) => ({ kind: "user" as const, id: u.id, title: u.name, subtitle: u.deletedAt ? "Deleted account" : u.email, href: `/dashboard/admin/accounts/${u.id}` })),
    ...workspaces.map((w) => ({ kind: "workspace" as const, id: w.id, title: w.name, subtitle: `${w.slug} · ${w.billingState}`, href: `/dashboard/admin/workspaces/${w.id}` })),
    ...platform.map((i) => ({ kind: "platformInvoice" as const, id: i.id, title: i.number, subtitle: `${i.workspace.name} · ${i.status} · ${rand(i.totalCents)}`, href: `/dashboard/admin/money/invoices/${i.id}` })),
    ...fees.map((i) => ({ kind: "feeInvoice" as const, id: i.id, title: i.number, subtitle: `${i.workspace.name} · ${i.status} · ${rand(i.totalCents)}`, href: `/dashboard/admin/money/fees?q=${encodeURIComponent(i.number)}` })),
    ...payments.map((p) => ({ kind: "payment" as const, id: p.id, title: p.reference, subtitle: `${p.purpose} · ${p.status} · ${rand(p.amountCents)}`, href: `/dashboard/admin/money/payments?q=${encodeURIComponent(p.reference)}` })),
    ...codes.map((d) => ({ kind: "code" as const, id: d.id, title: d.code, subtitle: `${d.description}${d.active ? "" : " · inactive"}`, href: `/dashboard/admin/money/codes/${d.id}` })),
    ...courses.map((c) => ({ kind: "course" as const, id: c.id, title: c.name, subtitle: c.workspace?.name ?? "", href: c.workspace ? `/dashboard/admin/workspaces/${c.workspace.id}?tab=courses` : "" })),
  ];
  // Exact id or number matches first.
  const exact = (h: SearchHit) => (h.id === q || h.title.toLowerCase() === q.toLowerCase() ? 0 : 1);
  return hits.sort((a, b) => exact(a) - exact(b)).slice(0, 30);
}
