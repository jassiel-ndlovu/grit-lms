/**
 * /dashboard/admin/money/aging: unpaid invoices by how long past due
 * (contracts/admin.md 8.8a, adminAging): platform invoices or parent fee
 * invoices, as of today or a chosen day. CSV kind `aging` (rows only).
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { AGING_FILTERS, AGING_LABEL } from "@/components/admin/money/books-labels";
import { Day, EmptyNote, Rand, WsLink } from "@/components/admin/money/money-bits";
import { moneyExportHref } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { adminAging } from "@/features/admin/console/books-queries";
import { formatRand } from "@/features/courses/lib/billing-ui";

export const metadata = { title: "Aging · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Invoice" },
  { header: "Workspace" },
  { header: "Due" },
  { header: "Days past due", align: "right" },
  { header: "Owed", align: "right" },
];

export default async function AgingPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx } = await requireAdminPage(adminRoutes.aging);
  const f = readFilters(await searchParams, AGING_FILTERS);
  const kind = (f.kind ?? "platform") as "platform" | "fees";
  const asOf = f.asOf ? `${f.asOf}T23:59:59+02:00` : undefined;
  const r = await adminAging({ kind, asOf });
  const base = adminRoutes.aging;
  const shown = f.bucket ? r.rows.filter((x) => x.bucket === f.bucket) : r.rows;
  const total = r.buckets.reduce((a, b) => a + b.cents, 0);

  const rows: AdminRow[] = shown.map((x) => ({
    id: x.id,
    href: kind === "fees" ? adminRoutes.fee(x.id) : adminRoutes.invoice(x.id),
    tone: x.bucket === "90+" ? "danger" : undefined,
    cells: [
      <Link key="n" className="font-mono text-xs hover:underline" href={kind === "fees" ? adminRoutes.fee(x.id) : adminRoutes.invoice(x.id)}>{x.number}</Link>,
      <WsLink key="w" ws={{ id: x.workspaceId, name: x.workspaceName }} tab="billing" />,
      <Day key="d" iso={x.dueAt} ctx={ctx} />,
      <span key="p" className="tabular-nums">{x.daysPastDue}</span>,
      <Rand key="c" cents={x.cents} />,
    ],
    csv: [x.number, x.workspaceName, x.dueAt, x.daysPastDue, x.cents, x.bucket, x.workspaceId, x.id],
  }));

  return (
    <AdminFrame
      section="money"
      crumbs={[{ label: "Aging" }]}
      title="Aging"
      description={`Unpaid ${kind === "fees" ? "parent fee" : "platform"} invoices past their due date, ${f.asOf ? "as on the day chosen" : "as of now"}. ${formatRand(total)} owed in all.`}
    >
      <FilterBar
        searchKey={null}
        selects={[
          { key: "kind", label: "Invoices", emptyLabel: "Platform", options: [{ value: "fees", label: "Parent fees" }] },
          { key: "bucket", label: "Past due", options: Object.entries(AGING_LABEL).map(([value, label]) => ({ value, label })) },
        ]}
        dates={[{ key: "asOf", label: "As on" }]}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {r.buckets.map((b) => (
          <Link
            key={b.bucket}
            href={withFilters(base, f, { bucket: f.bucket === b.bucket ? "" : b.bucket })}
            aria-current={f.bucket === b.bucket ? "true" : undefined}
            className="border-border bg-card hover:bg-muted/50 aria-[current]:border-primary rounded-lg border p-4"
          >
            <p className="text-muted-foreground text-xs">{AGING_LABEL[b.bucket]}</p>
            <p className={`mt-1 text-2xl font-semibold tabular-nums ${b.bucket === "90+" && b.cents ? "text-destructive" : ""}`}>{formatRand(b.cents)}</p>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {b.invoices} {b.invoices === 1 ? "invoice" : "invoices"}, {b.workspaces} {b.workspaces === 1 ? "workspace" : "workspaces"}
            </p>
          </Link>
        ))}
      </div>
      {r.truncated ? <p role="alert" className="text-sm">The list stops at 5,000 unpaid invoices, so these totals may be short.</p> : null}
      <AdminTable
        label="Unpaid invoices past due"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["number", "workspace", "dueAt", "daysPastDue", "cents", "bucket", "workspaceId", "id"]}
        csvName={`aging-${kind}`}
        exportHref={moneyExportHref("aging", { kind, asOf })}
        empty={<EmptyNote>Nothing is past due.</EmptyNote>}
      />
    </AdminFrame>
  );
}
