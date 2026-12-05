/**
 * /dashboard/admin/money/reconcile: payments checked against their
 * allocations, payment events, invoices and refunds (contracts/admin.md
 * 4.7, adminReconcile). Shows only mismatches unless `?all=yes`. CSV kind
 * `reconciliation`.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { Chip, Day, EmptyNote, Rand } from "@/components/admin/money/money-bits";
import { PAYMENT_PURPOSE, PAYMENT_STATUS, RECONCILE_FILTERS, RECONCILE_PROBLEM, endOfDay, moneyExportHref, optionsOf, statusOf } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { StatusChip } from "@/components/shell/status-chip";
import { adminReconcile } from "@/features/admin/console/money-queries";

export const metadata = { title: "Reconciliation · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Payment" },
  { header: "For", hideBelow: "md" },
  { header: "Status" },
  { header: "Amount", align: "right" },
  { header: "Allocated", align: "right", hideBelow: "md" },
  { header: "Events", align: "right", hideBelow: "lg" },
  { header: "Last event", hideBelow: "lg" },
  { header: "Problems" },
  { header: "Started", hideBelow: "md" },
];

export default async function ReconcilePage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx } = await requireAdminPage(adminRoutes.reconcile);
  const f = readFilters(await searchParams, RECONCILE_FILTERS);
  const onlyMismatches = f.all !== "yes";
  const to = endOfDay(f.to);
  const page = await adminReconcile({ from: f.from, to, purpose: f.purpose as never, onlyMismatches, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.reconcile;

  const rows: AdminRow[] = page.rows.map((r) => {
    const p = r.payment;
    return {
      id: p.id,
      href: adminRoutes.payment(p.id),
      tone: r.problems.length ? "danger" : undefined,
      cells: [
        <Link key="r" className="font-mono text-xs hover:underline" href={adminRoutes.payment(p.id)}>{p.reference}</Link>,
        statusOf(PAYMENT_PURPOSE, p.purpose).label,
        <Chip key="s" table={PAYMENT_STATUS} value={p.status} />,
        <Rand key="a" cents={p.amountCents} />,
        <Rand key="al" cents={r.allocatedCents} dash />,
        <span key="e" className="tabular-nums">{r.providerEvents}</span>,
        r.lastEventType ? <code key="l" className="text-xs">{r.lastEventType}</code> : "—",
        r.problems.length ? (
          <span key="p" className="flex flex-wrap gap-1">
            {r.problems.map((x) => {
              const l = statusOf(RECONCILE_PROBLEM, x);
              return <StatusChip key={x} tone={l.tone}>{l.label}</StatusChip>;
            })}
          </span>
        ) : (
          <StatusChip key="p" tone="success">Matches</StatusChip>
        ),
        <Day key="c" iso={p.createdAt} ctx={ctx} time />,
      ],
      csv: [p.reference, p.purpose, p.status, p.amountCents, r.allocatedCents, r.providerEvents, r.lastEventType, r.problems.join(" "), p.createdAt, p.id],
    };
  });

  return (
    <AdminFrame
      section="money"
      crumbs={[{ label: "Reconciliation" }]}
      title="Reconciliation"
      description="Each payment checked against how it was allocated, the payment events received for it, its invoice and its refunds. Open a payment to see why."
    >
      <FilterBar
        searchKey={null}
        selects={[
          { key: "purpose", label: "For", options: optionsOf(PAYMENT_PURPOSE) },
          { key: "all", label: "Show", options: [{ value: "yes", label: "Every payment" }] },
        ]}
        dates={[
          { key: "from", label: "From" },
          { key: "to", label: "To" },
        ]}
      />
      <ul className="text-muted-foreground grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
        <li><b className="text-foreground">Allocations don&apos;t add up</b>: a parent payment whose split across invoices isn&apos;t its amount.</li>
        <li><b className="text-foreground">No payment event</b>: a succeeded payment the card processor never confirmed.</li>
        <li><b className="text-foreground">Event failed</b>: an event for it that Nexa couldn&apos;t process.</li>
        <li><b className="text-foreground">Invoice and payment disagree</b>: a paid invoice with a failed payment, or the reverse.</li>
        <li><b className="text-foreground">Refund pending over 7 days</b>: a refund the card processor hasn&apos;t finished.</li>
      </ul>
      <AdminTable
        label="Reconciliation"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["reference", "purpose", "status", "amountCents", "allocatedCents", "events", "lastEvent", "problems", "createdAt", "paymentId"]}
        csvName="reconciliation"
        exportHref={moneyExportHref("reconciliation", { from: f.from, to, purpose: f.purpose, onlyMismatches: onlyMismatches ? "yes" : undefined })}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>{onlyMismatches ? "Every payment in this range reconciles." : "No payments in this range."}</EmptyNote>}
      />
    </AdminFrame>
  );
}
