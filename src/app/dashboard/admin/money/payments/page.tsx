/**
 * /dashboard/admin/money/payments: every card payment (contracts/admin.md
 * 4.4, adminListPayments). With status Failed it lists adminFailedPayments
 * instead, which adds the last error. Search by reference or id. CSV kind
 * `payments`, or `failed-payments`.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { Chip, Day, EmptyNote, IdFilterChips, PersonLink, Rand } from "@/components/admin/money/money-bits";
import { PAYMENT_FILTERS, PAYMENT_PURPOSE, PAYMENT_STATUS, endOfDay, moneyExportHref, optionsOf, statusOf } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { adminFailedPayments, adminListPayments } from "@/features/admin/console/money-queries";

export const metadata = { title: "Payments · Nexa admin" };

const ID_FILTERS = ["workspaceId", "payerUserId"] as const;

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx } = await requireAdminPage(adminRoutes.payments);
  const f = readFilters(await searchParams, PAYMENT_FILTERS);
  const failed = f.status === "FAILED";
  const to = endOfDay(f.to);
  const page = failed
    ? await adminFailedPayments({ from: f.from, to, purpose: f.purpose as never, cursor: f.cursor, limit: 50 })
    : await adminListPayments({ q: f.q, purpose: f.purpose as never, status: f.status as never, workspaceId: f.workspaceId, payerUserId: f.payerUserId, from: f.from, to, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.payments;

  const columns: AdminColumn[] = [
    { header: "Reference" },
    { header: "For" },
    { header: "Status" },
    { header: "Amount", align: "right" },
    { header: "Refunded", align: "right", hideBelow: "md" },
    { header: "Commission", align: "right", hideBelow: "lg" },
    { header: "Payer", hideBelow: "md" },
    { header: failed ? "Last error" : "Paid" },
    { header: "Started", hideBelow: "lg" },
  ];

  const rows: AdminRow[] = page.rows.map((r) => {
    const lastError = "lastError" in r ? (r.lastError as string | null) : null;
    return {
      id: r.id,
      href: adminRoutes.payment(r.id),
      tone: r.status === "FAILED" ? "danger" : r.status === "ABANDONED" ? "muted" : undefined,
      cells: [
        <Link key="r" className="font-mono text-xs hover:underline" href={adminRoutes.payment(r.id)}>{r.reference}</Link>,
        statusOf(PAYMENT_PURPOSE, r.purpose).label,
        <Chip key="s" table={PAYMENT_STATUS} value={r.status} />,
        <Rand key="a" cents={r.amountCents} />,
        <Rand key="rf" cents={r.refundedCents} dash />,
        <Rand key="c" cents={r.commissionCents} dash />,
        <PersonLink key="p" person={r.payer} />,
        failed ? <span key="e" className="text-destructive text-xs">{lastError ?? "—"}</span> : <Day key="pd" iso={r.paidAt} ctx={ctx} time />,
        <Day key="c2" iso={r.createdAt} ctx={ctx} time />,
      ],
      csv: [r.reference, r.purpose, r.status, r.amountCents, r.feeCents, r.commissionCents, r.refundedCents, r.workspaceId, r.payer?.id ?? null, r.platformInvoiceId, r.channel, r.paidAt, r.createdAt, lastError, r.id],
    };
  });

  return (
    <AdminFrame section="money" crumbs={[{ label: "Payments" }]} title="Payments" description="Every card payment: platform invoices, parent fees, AI credits and payout recoveries. Open one for its allocations, refunds and payment events.">
      <FilterBar
        searchLabel="Reference or payment id"
        selects={[
          { key: "status", label: "Status", options: optionsOf(PAYMENT_STATUS) },
          { key: "purpose", label: "For", options: optionsOf(PAYMENT_PURPOSE) },
        ]}
        dates={[
          { key: "from", label: "From" },
          { key: "to", label: "To" },
        ]}
      />
      {failed && (f.q || f.workspaceId || f.payerUserId) ? (
        <p className="text-muted-foreground text-sm">Failed payments are listed by date and purpose only; the search and the workspace or payer filter don&apos;t apply to them.</p>
      ) : (
        <IdFilterChips base={base} f={f} keys={ID_FILTERS} lead="Only payments with" />
      )}
      <AdminTable
        label="Payments"
        columns={columns}
        rows={rows}
        csvHeaders={["reference", "purpose", "status", "amountCents", "feeCents", "commissionCents", "refundedCents", "workspaceId", "payerId", "platformInvoiceId", "channel", "paidAt", "createdAt", "lastError", "id"]}
        csvName={failed ? "failed-payments" : "payments"}
        exportHref={failed ? moneyExportHref("failed-payments", { from: f.from, to, purpose: f.purpose }) : moneyExportHref("payments", { ...f, to })}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>No payments match these filters. Search by the full or part reference.</EmptyNote>}
      />
    </AdminFrame>
  );
}
