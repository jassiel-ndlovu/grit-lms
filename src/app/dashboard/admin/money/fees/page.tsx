/**
 * /dashboard/admin/money/fees: parent fee invoices across every workspace
 * (contracts/admin.md 4.3, adminListFeeInvoices). Rows open the fee
 * invoice page. CSV kind `fee-invoices`.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { Chip, Day, EmptyNote, IdFilterChips, PersonLink, Rand, WsLink } from "@/components/admin/money/money-bits";
import { FEE_INVOICE_FILTERS, FEE_INVOICE_STATUS, endOfDay, moneyExportHref, optionsOf, yesNo } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { adminListFeeInvoices } from "@/features/admin/console/money-queries";

export const metadata = { title: "Fee invoices · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Number" },
  { header: "Workspace" },
  { header: "Learner" },
  { header: "Payer", hideBelow: "md" },
  { header: "Status" },
  { header: "Total", align: "right" },
  { header: "Refunded", align: "right", hideBelow: "lg" },
  { header: "Due" },
  { header: "Paid", hideBelow: "lg" },
];

const ID_FILTERS = ["workspaceId", "studentUserId", "payerUserId", "payoutAccountId"] as const;

export default async function FeeInvoicesPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx } = await requireAdminPage(adminRoutes.fees);
  const f = readFilters(await searchParams, FEE_INVOICE_FILTERS);
  const page = await adminListFeeInvoices({
    status: f.status ? [f.status as never] : undefined,
    overdue: yesNo(f.overdue),
    workspaceId: f.workspaceId,
    studentUserId: f.studentUserId,
    payerUserId: f.payerUserId,
    payoutAccountId: f.payoutAccountId,
    dueFrom: f.dueFrom,
    dueTo: endOfDay(f.dueTo),
    cursor: f.cursor,
    limit: 50,
  });
  const base = adminRoutes.fees;
  const now = Date.now();

  const rows: AdminRow[] = page.rows.map((r) => ({
    id: r.id,
    href: adminRoutes.fee(r.id),
    tone: r.status === "VOID" ? "muted" : r.status === "OPEN" && new Date(r.dueAt).getTime() < now ? "danger" : undefined,
    cells: [
      <Link key="n" className="font-mono text-xs hover:underline" href={adminRoutes.fee(r.id)}>{r.number}</Link>,
      <WsLink key="w" ws={r.workspace} />,
      <PersonLink key="s" person={r.student} />,
      <PersonLink key="p" person={r.payer} />,
      <Chip key="st" table={FEE_INVOICE_STATUS} value={r.status} />,
      <Rand key="t" cents={r.totalCents} />,
      <Rand key="r" cents={r.refundedCents} dash />,
      <Day key="d" iso={r.dueAt} ctx={ctx} />,
      <Day key="pd" iso={r.paidAt} ctx={ctx} />,
    ],
    csv: [r.number, r.workspace.id, r.workspace.name, r.student.id, r.student.name, r.payer?.id ?? null, r.payer?.name ?? null, r.status, r.totalCents, r.discountCents, r.refundedCents, r.issuedAt, r.dueAt, r.paidAt, r.paidVia, r.id],
  }));

  return (
    <AdminFrame section="money" crumbs={[{ label: "Fee invoices" }]} title="Fee invoices" description="What workspaces billed parents and learners through Nexa. Open one for its lines, payments and refunds.">
      <FilterBar
        searchKey={null}
        selects={[
          { key: "status", label: "Status", options: optionsOf(FEE_INVOICE_STATUS) },
          { key: "overdue", label: "Overdue", options: [{ value: "yes", label: "Overdue only" }] },
        ]}
        dates={[
          { key: "dueFrom", label: "Due from" },
          { key: "dueTo", label: "Due to" },
        ]}
      />
      <IdFilterChips base={base} f={f} keys={ID_FILTERS} lead="Only invoices with" />
      <AdminTable
        label="Fee invoices"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["number", "workspaceId", "workspace", "learnerId", "learner", "payerId", "payer", "status", "totalCents", "discountCents", "refundedCents", "issuedAt", "dueAt", "paidAt", "paidVia", "id"]}
        csvName="fee-invoices"
        exportHref={moneyExportHref("fee-invoices", { ...f, dueTo: endOfDay(f.dueTo) })}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>No fee invoices match these filters.</EmptyNote>}
      />
    </AdminFrame>
  );
}
