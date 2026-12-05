/**
 * /dashboard/admin/money/events: what the card processor sent Nexa
 * (contracts/admin.md 4.7, adminListProviderEvents), with each payload.
 * A failed or stuck one can be retried. CSV kind `provider-events`.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { RetryEvent } from "@/components/admin/money/money-actions";
import { Chip, Day, EmptyNote, IdFilterChips } from "@/components/admin/money/money-bits";
import { EVENT_FILTERS, EVENT_STATUS, endOfDay, moneyExportHref, optionsOf } from "@/components/admin/money/money-labels";
import { JsonPane } from "@/components/admin/raw";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { adminListProviderEvents } from "@/features/admin/console/money-queries";

export const metadata = { title: "Payment events · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Received" },
  { header: "Type" },
  { header: "Reference" },
  { header: "Status" },
  { header: "Tries", align: "right", hideBelow: "md" },
  { header: "Processed", hideBelow: "lg" },
  { header: "Error and payload" },
];

export default async function ProviderEventsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.events);
  const f = readFilters(await searchParams, EVENT_FILTERS);
  const to = endOfDay(f.to);
  const page = await adminListProviderEvents({ status: f.status as never, type: f.type, reference: f.reference, from: f.from, to, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.events;

  const rows: AdminRow[] = page.rows.map((e) => ({
    id: e.id,
    tone: e.status === "FAILED" ? "danger" : e.status === "IGNORED" ? "muted" : undefined,
    cells: [
      <Day key="r" iso={e.receivedAt} ctx={ctx} time />,
      <Link key="t" className="hover:underline" href={withFilters(base, f, { type: e.type })}><code className="text-xs">{e.type}</code></Link>,
      e.reference ? (
        <span key="ref" className="flex flex-col gap-0.5">
          <Link className="font-mono text-xs hover:underline" href={withFilters(base, f, { reference: e.reference })}>{e.reference}</Link>
          <Link className="text-muted-foreground text-xs hover:underline" href={`${adminRoutes.payments}?q=${encodeURIComponent(e.reference)}`}>Find the payment</Link>
        </span>
      ) : (
        "—"
      ),
      <Chip key="s" table={EVENT_STATUS} value={e.status} />,
      <span key="a" className="tabular-nums">{e.attempts}</span>,
      <Day key="p" iso={e.processedAt} ctx={ctx} time />,
      <div key="d" className="min-w-56 space-y-1">
        {e.error ? <p className="text-destructive text-xs">{e.error}</p> : null}
        <JsonPane value={e.payload} title="Payload" />
        {perms.money && (e.status === "FAILED" || e.status === "RECEIVED") ? <RetryEvent event={{ id: e.id, type: e.type, reference: e.reference }} /> : null}
      </div>,
    ],
    csv: [e.receivedAt, e.provider, e.type, e.reference, e.status, e.attempts, e.processedAt, e.error, e.id],
  }));

  return (
    <AdminFrame section="money" crumbs={[{ label: "Payment events" }]} title="Payment events" description="Every message the card processor sent Nexa about a payment, refund or transfer, newest first.">
      <FilterBar
        searchKey="reference"
        searchLabel="Payment reference"
        selects={[{ key: "status", label: "Status", options: optionsOf(EVENT_STATUS) }]}
        dates={[
          { key: "from", label: "From" },
          { key: "to", label: "To" },
        ]}
      />
      <IdFilterChips base={base} f={f} keys={["type"]} lead="Only events with" />
      <AdminTable
        label="Payment events"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["receivedAt", "provider", "type", "reference", "status", "attempts", "processedAt", "error", "id"]}
        csvName="payment-events"
        exportHref={moneyExportHref("provider-events", { ...f, to })}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>No payment events match these filters.</EmptyNote>}
      />
    </AdminFrame>
  );
}
