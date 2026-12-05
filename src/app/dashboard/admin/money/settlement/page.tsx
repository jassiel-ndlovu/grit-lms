/**
 * /dashboard/admin/money/settlement: card payments checked against the
 * payment provider's own list, day by day (contracts/admin.md 8.8a,
 * adminListReconciliationItems). The nightly check adds what differs; an
 * admin resolves each with a note, or checks an older day. CSV kind
 * `reconciliation-items`.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { ReopenSettlementItem, ResolveSettlementItem, RunSettlementCheck } from "@/components/admin/money/books-actions";
import { SETTLEMENT_FILTERS, SETTLEMENT_KIND, SETTLEMENT_STATUS, dayBefore } from "@/components/admin/money/books-labels";
import { Chip, Day, EmptyNote, Rand } from "@/components/admin/money/money-bits";
import { moneyExportHref, optionsOf, saBucket } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { adminListReconciliationItems } from "@/features/admin/console/books-queries";

export const metadata = { title: "Settlement checks · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Day" },
  { header: "Reference" },
  { header: "What differs" },
  { header: "In Nexa", align: "right" },
  { header: "Provider", align: "right" },
  { header: "Status" },
  { header: "Note", hideBelow: "lg" },
  { header: "" },
];

export default async function SettlementPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.settlement);
  const f = readFilters(await searchParams, SETTLEMENT_FILTERS);
  const status = f.status ?? "OPEN";
  const query = { status: status === "ALL" ? undefined : (status as "OPEN" | "RESOLVED"), kind: f.kind, from: f.from, to: f.to };
  const page = await adminListReconciliationItems({ ...query, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.settlement;

  const rows: AdminRow[] = page.rows.map((r) => ({
    id: r.id,
    tone: r.status === "OPEN" ? "danger" : undefined,
    cells: [
      r.day,
      r.paymentId ? (
        <Link key="r" className="font-mono text-xs hover:underline" href={adminRoutes.payment(r.paymentId)}>{r.reference}</Link>
      ) : (
        <span key="r" className="font-mono text-xs">{r.reference}</span>
      ),
      <Chip key="k" table={SETTLEMENT_KIND} value={r.kind} />,
      <Rand key="l" cents={r.localCents} dash />,
      <Rand key="p" cents={r.providerCents} dash />,
      <span key="s" className="flex flex-col gap-0.5">
        <Chip table={SETTLEMENT_STATUS} value={r.status} />
        {r.resolvedAt ? <span className="text-muted-foreground text-xs"><Day iso={r.resolvedAt} ctx={ctx} /></span> : null}
      </span>,
      <span key="n" className="text-muted-foreground line-clamp-2 text-xs">{r.resolutionNote ?? "—"}</span>,
      perms.money ? (
        r.status === "OPEN" ? <ResolveSettlementItem key="a" item={{ id: r.id, reference: r.reference, kind: r.kind }} /> : <ReopenSettlementItem key="a" item={{ id: r.id, reference: r.reference }} />
      ) : null,
    ],
    csv: [r.day, r.reference, r.kind, r.localCents, r.providerCents, r.status, r.resolvedAt, r.resolutionNote, r.paymentId, r.id],
  }));

  return (
    <AdminFrame
      section="money"
      crumbs={[{ label: "Settlement checks" }]}
      title="Settlement checks"
      description="Each night, the last two days' card payments are compared with the payment provider's list. Anything that differs lands here until someone resolves it. Days are South African time."
      actions={perms.money ? <RunSettlementCheck latestDay={dayBefore(saBucket(new Date(), "day"))} /> : null}
    >
      <FilterBar
        searchKey={null}
        selects={[
          { key: "status", label: "Status", options: [{ value: "OPEN", label: "Open" }, { value: "RESOLVED", label: "Resolved" }, { value: "ALL", label: "Any status" }] },
          { key: "kind", label: "What differs", options: optionsOf(SETTLEMENT_KIND) },
        ]}
        dates={[
          { key: "from", label: "From day" },
          { key: "to", label: "To day" },
        ]}
      />
      <AdminTable
        label="Settlement check items"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["day", "reference", "kind", "localCents", "providerCents", "status", "resolvedAt", "resolutionNote", "paymentId", "id"]}
        csvName="settlement-checks"
        exportHref={moneyExportHref("reconciliation-items", { ...f, status: query.status })}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>{status === "OPEN" ? "Nothing to resolve: every checked payment matched." : "No items match these filters."}</EmptyNote>}
      />
    </AdminFrame>
  );
}
