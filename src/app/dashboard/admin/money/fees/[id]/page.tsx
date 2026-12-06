/**
 * /dashboard/admin/money/fees/[id]: one parent fee invoice
 * (contracts/admin.md 4.3, adminGetFeeInvoice): lines, the payments
 * allocated to it, refunds, payments recorded outside Nexa, and its audit.
 * Actions: change the due date, mark paid outside Nexa, void, and refund
 * what was paid by card (admin.refund).
 */

import Link from "next/link";
import { notFound } from "next/navigation";

import { VoidOffsitePayment } from "@/components/admin/money/invoice-actions";
import { AdminFrame } from "@/components/admin/admin-frame";
import { AuditTimeline, toAuditEntry } from "@/components/admin/audit-timeline";
import { MiniTable } from "@/components/admin/mini-table";
import { FeeInvoiceActions, RefundFee } from "@/components/admin/money/money-actions";
import { Chip, Day, PersonLink, Rand, WsLink } from "@/components/admin/money/money-bits";
import { FEE_INVOICE_STATUS, PAYMENT_STATUS, REFUND_STATUS } from "@/components/admin/money/money-labels";
import { CopyId, JsonPane } from "@/components/admin/raw";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { PageSection } from "@/components/shell/page-frame";
import { PropertyList, PropertyRow } from "@/components/ui/property-list";
import { adminGetFeeInvoice } from "@/features/admin/console/money-queries";

export const metadata = { title: "Fee invoice · Nexa admin" };

type Fee = Awaited<ReturnType<typeof adminGetFeeInvoice>>;

export default async function FeeInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, perms } = await requireAdminPage(adminRoutes.fee(id));
  let inv: Fee;
  try {
    inv = await adminGetFeeInvoice({ id });
  } catch {
    notFound();
  }
  const paidOffsite = inv.offsitePayments.filter((o) => !o.voidedAt).reduce((s, o) => s + o.amountCents, 0);
  const paidOnline = inv.allocations.reduce((s, a) => s + a.amountCents, 0);

  return (
    <AdminFrame
      section="money"
      type="record"
      crumbs={[{ label: "Fee invoices", href: adminRoutes.fees }, { label: inv.number }]}
      eyebrow="Fee invoice"
      title={inv.number}
      status={<Chip table={FEE_INVOICE_STATUS} value={inv.status} />}
      description={<CopyId id={inv.id} label="invoice id" />}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {perms.money ? <FeeInvoiceActions inv={{ id: inv.id, number: inv.number, status: inv.status, totalCents: inv.totalCents, paidCents: paidOnline + paidOffsite, dueAt: inv.dueAt }} /> : null}
          {perms.refund && (inv.status === "PAID" || inv.status === "PARTIALLY_REFUNDED") ? <RefundFee inv={{ id: inv.id, number: inv.number, refundableCents: Math.max(0, paidOnline - inv.refundedCents) }} /> : null}
        </div>
      }
    >
      <div className="grid gap-6 lg:grid-cols-2">
        <PageSection title="Invoice">
          <PropertyList>
            <PropertyRow label="Workspace"><WsLink ws={inv.workspace} /></PropertyRow>
            <PropertyRow label="Learner"><PersonLink person={inv.student} /></PropertyRow>
            <PropertyRow label="Payer"><PersonLink person={inv.payer} /></PropertyRow>
            <PropertyRow label="Subtotal"><Rand cents={inv.subtotalCents} /></PropertyRow>
            <PropertyRow label="Discount"><Rand cents={inv.discountCents} dash /></PropertyRow>
            <PropertyRow label="Total"><Rand cents={inv.totalCents} /></PropertyRow>
            <PropertyRow label="Paid online"><Rand cents={paidOnline} dash /></PropertyRow>
            <PropertyRow label="Paid outside Nexa"><Rand cents={paidOffsite} dash /></PropertyRow>
            <PropertyRow label="Refunded"><Rand cents={inv.refundedCents} dash /></PropertyRow>
            <PropertyRow label="Issued"><Day iso={inv.issuedAt} ctx={ctx} /></PropertyRow>
            <PropertyRow label="Due"><Day iso={inv.dueAt} ctx={ctx} /></PropertyRow>
            <PropertyRow label="Paid"><Day iso={inv.paidAt} ctx={ctx} />{inv.paidVia ? ` · ${String(inv.paidVia).toLowerCase()}` : ""}</PropertyRow>
            <PropertyRow label="Payout account">
              {inv.payoutAccountId ? <Link className="font-mono text-xs hover:underline" href={`${adminRoutes.fees}?payoutAccountId=${inv.payoutAccountId}`}>{inv.payoutAccountId}</Link> : "—"}
            </PropertyRow>
          </PropertyList>
        </PageSection>
        <PageSection title="Raw">
          <JsonPane value={inv} title="Everything on this page" />
        </PageSection>
      </div>

      <PageSection title="Lines">
        <MiniTable
          label="Lines"
          headers={["Description", "Qty", "Unit", "Amount", "Discount code"]}
          align={[undefined, "right", "right", "right"]}
          empty="No lines."
          rows={inv.lines.map((l) => ({
            key: l.id,
            cells: [l.description, l.quantity, <Rand key="u" cents={l.unitAmountCents} />, <Rand key="a" cents={l.amountCents} />, l.discountCodeId ? <Link key="c" className="font-mono text-xs hover:underline" href={`${adminRoutes.redemptions}?discountCodeId=${l.discountCodeId}`}>{l.discountCodeId.slice(0, 10)}…</Link> : "—"],
          }))}
        />
      </PageSection>

      <PageSection title="Payments allocated" description="Each online payment's share of this invoice, after Nexa's commission and the card fee.">
        <MiniTable
          label="Payments allocated"
          headers={["Reference", "Status", "Allocated", "To the workspace", "Commission", "Card fee share"]}
          align={[undefined, undefined, "right", "right", "right", "right"]}
          empty="No online payments."
          rows={inv.allocations.map((a) => ({
            key: a.id,
            cells: [
              <Link key="r" className="font-mono text-xs hover:underline" href={adminRoutes.payment(a.paymentId)}>{a.payment.reference}</Link>,
              <Chip key="s" table={PAYMENT_STATUS} value={a.payment.status} />,
              <Rand key="a" cents={a.amountCents} />,
              <Rand key="sh" cents={a.shareCents} />,
              <Rand key="c" cents={a.commissionCents} />,
              <Rand key="f" cents={a.feeShareCents} />,
            ],
          }))}
        />
      </PageSection>

      <PageSection title="Refunds">
        <MiniTable
          label="Refunds"
          headers={["When", "Amount", "Status", "Reason", "Payment"]}
          align={[undefined, "right"]}
          empty="No refunds."
          rows={inv.refunds.map((r) => ({
            key: r.id,
            cells: [<Day key="d" iso={r.createdAt} ctx={ctx} time />, <Rand key="a" cents={r.amountCents} />, <Chip key="s" table={REFUND_STATUS} value={r.status} />, r.reason ?? "—", <Link key="p" className="font-mono text-xs hover:underline" href={adminRoutes.payment(r.paymentId)}>{r.paymentId.slice(0, 10)}…</Link>],
          }))}
        />
      </PageSection>

      <PageSection title="Paid outside Nexa" description="Cash, EFT or other payments the workspace recorded by hand.">
        <MiniTable
          label="Paid outside Nexa"
          headers={["Received", "Method", "Amount", "Reference", "Note", "State", ""]}
          align={[undefined, undefined, "right"]}
          empty="None recorded."
          rows={inv.offsitePayments.map((o) => ({
            key: o.id,
            muted: Boolean(o.voidedAt),
            cells: [<Day key="d" iso={o.receivedOn} ctx={ctx} />, String(o.method).toLowerCase(), <Rand key="a" cents={o.amountCents} />, o.reference ?? "—", o.note ?? "—", o.voidedAt ? `Voided: ${o.voidReason ?? ""}` : "Counts", perms.money && !o.voidedAt ? <VoidOffsitePayment key="v" payment={{ id: o.id, amountCents: o.amountCents, receivedOn: o.receivedOn.slice(0, 10), method: String(o.method) }} invoiceNumber={inv.number} /> : null],
          }))}
        />
      </PageSection>

      <PageSection title="Audit" description="The newest 50 changes to this invoice.">
        <AuditTimeline entries={inv.audit.map(toAuditEntry)} ctx={ctx} />
      </PageSection>
    </AdminFrame>
  );
}
