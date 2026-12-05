/**
 * /dashboard/admin/money/payments/[id]: one card payment
 * (contracts/admin.md 4.4, adminGetPayment): how it was split across
 * invoices, its refunds, payout recovery deductions, and every payment
 * event received for its reference, with the raw payload.
 */

import Link from "next/link";
import { notFound } from "next/navigation";

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { Chip, Day, PersonLink, Rand } from "@/components/admin/money/money-bits";
import { EVENT_STATUS, PAYMENT_PURPOSE, PAYMENT_STATUS, REFUND_STATUS, statusOf } from "@/components/admin/money/money-labels";
import { CopyId, JsonPane } from "@/components/admin/raw";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { PageSection } from "@/components/shell/page-frame";
import { Button } from "@/components/ui/button";
import { PropertyList, PropertyRow } from "@/components/ui/property-list";
import { adminGetPayment } from "@/features/admin/console/money-queries";
import { formatRand } from "@/features/courses/lib/billing-ui";

export const metadata = { title: "Payment · Nexa admin" };

type Payment = Awaited<ReturnType<typeof adminGetPayment>>;

export default async function PaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx } = await requireAdminPage(adminRoutes.payment(id));
  let p: Payment;
  try {
    p = await adminGetPayment({ id });
  } catch {
    notFound();
  }

  return (
    <AdminFrame
      section="money"
      type="record"
      crumbs={[{ label: "Payments", href: adminRoutes.payments }, { label: p.reference }]}
      eyebrow={statusOf(PAYMENT_PURPOSE, p.purpose).label}
      title={<span className="font-mono">{p.reference}</span>}
      status={<Chip table={PAYMENT_STATUS} value={p.status} />}
      description={<CopyId id={p.id} label="payment id" />}
      actions={
        <Button asChild size="sm" variant="outline">
          <Link href={adminRoutes.audit({ targetId: p.id })}>Audit</Link>
        </Button>
      }
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <PageSection title="Payment">
          <PropertyList>
            <PropertyRow label="Amount"><Rand cents={p.amountCents} /></PropertyRow>
            <PropertyRow label="Card fee"><Rand cents={p.feeCents} dash /></PropertyRow>
            <PropertyRow label="Nexa commission"><Rand cents={p.commissionCents} dash /></PropertyRow>
            <PropertyRow label="Refunded"><Rand cents={p.refundedCents} dash /></PropertyRow>
            <PropertyRow label="Still refundable"><Rand cents={p.refundableCents} dash /></PropertyRow>
            <PropertyRow label="Payer"><PersonLink person={p.payer} /></PropertyRow>
            <PropertyRow label="Workspace">
              {p.workspaceId ? <Link className="hover:underline" href={adminRoutes.workspace(p.workspaceId, "billing")}>Open workspace</Link> : "—"}
            </PropertyRow>
            <PropertyRow label="Platform invoice">
              {p.platformInvoiceId ? <Link className="hover:underline" href={adminRoutes.invoice(p.platformInvoiceId)}>Open invoice</Link> : "—"}
            </PropertyRow>
            <PropertyRow label="Channel">{p.channel ?? "—"}</PropertyRow>
            <PropertyRow label="Started"><Day iso={p.createdAt} ctx={ctx} time /></PropertyRow>
            <PropertyRow label="Paid"><Day iso={p.paidAt} ctx={ctx} time /></PropertyRow>
          </PropertyList>
        </PageSection>
        <PageSection title="Raw">
          <JsonPane value={p} title="Everything on this page" />
        </PageSection>
      </div>

      <PageSection title="Allocations" description="How this payment was split across fee invoices and payout accounts.">
        <MiniTable
          label="Allocations"
          headers={["Invoice", "Allocated", "To the workspace", "Commission", "Card fee share"]}
          align={[undefined, "right", "right", "right", "right"]}
          empty="Not allocated to any fee invoice."
          rows={p.allocations.map((a) => ({
            key: a.id,
            cells: [
              a.invoiceId ? <Link key="i" className="font-mono text-xs hover:underline" href={adminRoutes.fee(a.invoiceId)}>{a.invoiceId.slice(0, 12)}…</Link> : "—",
              <Rand key="a" cents={a.amountCents} />,
              <Rand key="s" cents={a.shareCents} />,
              <Rand key="c" cents={a.commissionCents} />,
              <Rand key="f" cents={a.feeShareCents} />,
            ],
          }))}
        />
      </PageSection>

      <PageSection title="Refunds">
        <MiniTable
          label="Refunds"
          headers={["Asked", "Amount", "Commission returned", "Status", "Reason", "Processed", "Recovery"]}
          align={[undefined, "right", "right"]}
          empty="No refunds."
          rows={p.refunds.map((r) => ({
            key: r.id,
            cells: [
              <Day key="c" iso={r.createdAt} ctx={ctx} time />,
              <Rand key="a" cents={r.amountCents} />,
              <Rand key="cr" cents={r.commissionReturnedCents} dash />,
              <Chip key="s" table={REFUND_STATUS} value={r.status} />,
              r.reason ?? "—",
              <Day key="p" iso={r.processedAt} ctx={ctx} time />,
              r.recovery ? `${String(r.recovery.status).toLowerCase()} · ${formatRand(r.recovery.amountCents)}` : "—",
            ],
          }))}
        />
      </PageSection>

      {p.recoveryDeductions.length ? (
        <PageSection title="Payout recovery deductions" description="Money held back from this payment to repay an earlier refund.">
          <MiniTable
            label="Recovery deductions"
            headers={["When", "Amount", "Recovery"]}
            align={[undefined, "right"]}
            empty="None."
            rows={p.recoveryDeductions.map((d) => ({ key: d.id, cells: [<Day key="d" iso={d.createdAt} ctx={ctx} time />, <Rand key="a" cents={d.amountCents} />, <CopyId key="r" id={d.recoveryId} label="recovery id" />] }))}
          />
        </PageSection>
      ) : null}

      <PageSection
        title="Payment events"
        description="What the card processor told Nexa about this reference, oldest first."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href={`${adminRoutes.events}?reference=${encodeURIComponent(p.reference)}`}>Open in payment events</Link>
          </Button>
        }
      >
        <MiniTable
          label="Payment events"
          headers={["Received", "Type", "Status", "Tries", "Error", "Payload"]}
          empty="No events received for this reference."
          rows={p.events.map((e) => ({
            key: e.id,
            cells: [<Day key="r" iso={e.receivedAt} ctx={ctx} time />, <code key="t" className="text-xs">{e.type}</code>, <Chip key="s" table={EVENT_STATUS} value={e.status} />, e.attempts, e.error ?? "—", <JsonPane key="p" value={e.payload} title="Payload" />],
          }))}
        />
      </PageSection>
    </AdminFrame>
  );
}
