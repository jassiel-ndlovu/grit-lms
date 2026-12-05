/**
 * /dashboard/admin/money/invoices: every platform invoice Nexa sent a
 * workspace (contracts/admin.md 4.2, adminListPlatformInvoices). Filters in
 * the URL; rows open the billing admin's invoice page, which has the
 * actions. CSV kind `platform-invoices`.
 */

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { Chip, Day, EmptyNote, Rand, WsLink } from "@/components/admin/money/money-bits";
import {
  DUNNING_STAGE,
  PLATFORM_INVOICE_FILTERS,
  PLATFORM_INVOICE_STATUS,
  endOfDay,
  moneyExportHref,
  optionsOf,
  statusOf,
  yesNo,
} from "@/components/admin/money/money-labels";
import { InvoiceRowActions } from "@/components/admin/money/invoice-actions";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { adminListPlatformInvoices } from "@/features/admin/console/money-queries";

export const metadata = { title: "Platform invoices · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Number" },
  { header: "Workspace" },
  { header: "Status" },
  { header: "Total", align: "right" },
  { header: "Owing", align: "right" },
  { header: "Issued", hideBelow: "md" },
  { header: "Due" },
  { header: "Dunning", hideBelow: "lg" },
  { header: "Paid via", hideBelow: "lg" },
  { header: "" },
];

export default async function PlatformInvoicesPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.platformInvoices);
  const f = readFilters(await searchParams, PLATFORM_INVOICE_FILTERS);
  const page = await adminListPlatformInvoices({
    status: f.status ? [f.status as never] : undefined,
    dunningStage: f.dunningStage as never,
    overdue: yesNo(f.overdue),
    workspaceId: f.workspaceId,
    issuedFrom: f.issuedFrom,
    issuedTo: endOfDay(f.issuedTo),
    cursor: f.cursor,
    limit: 50,
  });
  const base = adminRoutes.platformInvoices;
  const now = Date.now();

  const rows: AdminRow[] = page.rows.map((r) => {
    const late = r.balanceCents > 0 && new Date(r.dueAt).getTime() < now;
    return {
      id: r.id,
      // A draft has no invoice page yet; act on it from this row.
      href: r.status === "DRAFT" ? undefined : adminRoutes.invoice(r.id),
      tone: r.status === "VOID" ? "muted" : late ? "danger" : undefined,
      cells: [
        <span key="n" className="font-mono text-xs">{r.number}</span>,
        <WsLink key="w" ws={r.workspace} tab="billing" />,
        <Chip key="s" table={PLATFORM_INVOICE_STATUS} value={r.status} />,
        <Rand key="t" cents={r.totalCents} />,
        <Rand key="o" cents={r.balanceCents} dash />,
        <Day key="i" iso={r.issuedAt} ctx={ctx} />,
        <Day key="d" iso={r.dueAt} ctx={ctx} />,
        r.dunningStage === "NONE" ? "—" : `${statusOf(DUNNING_STAGE, r.dunningStage).label}${r.attemptCount ? ` · ${r.attemptCount} tries` : ""}`,
        r.paidVia ? String(r.paidVia).toLowerCase() : "—",
        perms.money ? <InvoiceRowActions key="a" inv={{ id: r.id, number: r.number, status: r.status, workspace: r.workspace.name }} /> : null,
      ],
      csv: [r.number, r.workspace.id, r.workspace.name, r.status, r.totalCents, r.paidCents, r.balanceCents, r.issuedAt, r.dueAt, r.paidAt, r.dunningStage, r.id],
    };
  });

  return (
    <AdminFrame
      section="money"
      crumbs={[{ label: "Platform invoices" }]}
      title="Platform invoices"
      description="What Nexa billed each workspace. Issue, send or re-issue from a row; open one to record a payment or refund. New one-off invoices start from a workspace's Billing tab."
    >
      <FilterBar
        searchKey={null}
        selects={[
          { key: "status", label: "Status", options: optionsOf(PLATFORM_INVOICE_STATUS) },
          { key: "dunningStage", label: "Dunning", options: optionsOf(DUNNING_STAGE) },
          { key: "overdue", label: "Overdue", options: [{ value: "yes", label: "Overdue only" }] },
        ]}
        dates={[
          { key: "issuedFrom", label: "Issued from" },
          { key: "issuedTo", label: "Issued to" },
        ]}
      />
      <AdminTable
        label="Platform invoices"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["number", "workspaceId", "workspace", "status", "totalCents", "paidCents", "owingCents", "issuedAt", "dueAt", "paidAt", "dunningStage", "id"]}
        csvName="platform-invoices"
        exportHref={moneyExportHref("platform-invoices", { ...f, issuedTo: endOfDay(f.issuedTo) })}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>No platform invoices match these filters.</EmptyNote>}
      />
    </AdminFrame>
  );
}
