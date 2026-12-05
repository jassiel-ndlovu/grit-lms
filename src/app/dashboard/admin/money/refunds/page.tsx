/**
 * /dashboard/admin/money/refunds: every refund (contracts/admin.md 4.4,
 * adminListRefunds), with any payout recovery it started. Rows open the
 * payment. CSV kind `refunds`.
 */

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { Chip, Day, EmptyNote, IdFilterChips, PersonLink, Rand } from "@/components/admin/money/money-bits";
import { REFUND_FILTERS, REFUND_STATUS, endOfDay, moneyExportHref, optionsOf } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { adminListRefunds } from "@/features/admin/console/money-queries";

export const metadata = { title: "Refunds · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Asked" },
  { header: "Payment" },
  { header: "Amount", align: "right" },
  { header: "Commission returned", align: "right", hideBelow: "lg" },
  { header: "Status" },
  { header: "Reason" },
  { header: "Asked by", hideBelow: "md" },
  { header: "Processed", hideBelow: "md" },
  { header: "Recovery", hideBelow: "lg" },
];

export default async function RefundsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx } = await requireAdminPage(adminRoutes.refunds);
  const f = readFilters(await searchParams, REFUND_FILTERS);
  const to = endOfDay(f.to);
  const page = await adminListRefunds({ status: f.status as never, workspaceId: f.workspaceId, from: f.from, to, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.refunds;
  const weekAgo = Date.now() - 7 * 86_400_000;

  const rows: AdminRow[] = page.rows.map((r) => ({
    id: r.id,
    href: adminRoutes.payment(r.paymentId),
    tone: r.status === "FAILED" || (r.status === "PENDING" && new Date(r.createdAt).getTime() < weekAgo) ? "danger" : undefined,
    cells: [
      <Day key="c" iso={r.createdAt} ctx={ctx} time />,
      <span key="p" className="font-mono text-xs">{r.reference}</span>,
      <Rand key="a" cents={r.amountCents} />,
      <Rand key="cr" cents={r.commissionReturnedCents} dash />,
      <Chip key="s" table={REFUND_STATUS} value={r.status} />,
      <span key="re" className="text-sm">{r.reason ?? "—"}</span>,
      <PersonLink key="by" person={r.requestedBy} tab="profile" />,
      <Day key="pr" iso={r.processedAt} ctx={ctx} time />,
      r.recovery ? <span key="rv" className="text-xs">{String(r.recovery.status).toLowerCase()} · <Rand cents={r.recovery.amountCents} /></span> : "—",
    ],
    csv: [r.createdAt, r.reference, r.paymentId, r.amountCents, r.commissionReturnedCents, r.status, r.reason, r.requestedBy.id, r.processedAt, r.recovery?.id ?? null, r.recovery?.status ?? null, r.id],
  }));

  return (
    <AdminFrame section="money" crumbs={[{ label: "Refunds" }]} title="Refunds" description="Every refund, newest first. A refund still pending after 7 days is marked. Refunds of parent fees already paid out start a payout recovery.">
      <FilterBar
        searchKey={null}
        selects={[{ key: "status", label: "Status", options: optionsOf(REFUND_STATUS) }]}
        dates={[
          { key: "from", label: "From" },
          { key: "to", label: "To" },
        ]}
      />
      <IdFilterChips base={base} f={f} keys={["workspaceId"]} lead="Only refunds with" />
      <AdminTable
        label="Refunds"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["askedAt", "reference", "paymentId", "amountCents", "commissionReturnedCents", "status", "reason", "askedById", "processedAt", "recoveryId", "recoveryStatus", "id"]}
        csvName="refunds"
        exportHref={moneyExportHref("refunds", { ...f, to })}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>No refunds match these filters.</EmptyNote>}
      />
    </AdminFrame>
  );
}
