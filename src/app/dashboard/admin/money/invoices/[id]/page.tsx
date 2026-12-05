/**
 * /dashboard/admin/money/invoices/[id]: one platform invoice, drafts
 * included (contracts/admin.md 8.11a, adminGetPlatformInvoiceDetail). Its
 * lines, payments, payments recorded outside Nexa and credit notes, with
 * the console's actions: issue, send, re-issue, edit (console-made, unpaid,
 * month open), void, mark paid outside Nexa, refund, and voiding a credit
 * note or an outside payment.
 */

import Link from "next/link";
import { notFound } from "next/navigation";

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { EditInvoice, InvoiceRowActions, VoidCreditNote, VoidOffsitePayment } from "@/components/admin/money/invoice-actions";
import { editBlocker } from "@/components/admin/money/invoice-labels";
import { Chip, Day, Rand, WsLink } from "@/components/admin/money/money-bits";
import { PAYMENT_STATUS, PLATFORM_INVOICE_STATUS, REFUND_STATUS } from "@/components/admin/money/money-labels";
import { CopyId } from "@/components/admin/raw";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { PageSection } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { PropertyList, PropertyRow } from "@/components/ui/property-list";
import { adminGetPlatformInvoiceDetail } from "@/features/admin/console/money-queries";
import { InvoiceActions, RefundButton } from "@/features/courses/components/admin-billing-dialogs";

export const metadata = { title: "Platform invoice · Nexa admin" };

const LINE_KIND: Record<string, string> = {
  ADVANCE: "Plan", CATCH_UP: "Catch-up", TIER_UPGRADE: "Plan change", ADDON: "Add-on", PASS_THROUGH: "At cost",
  DISCOUNT: "Discount", CREDIT: "Credit", COMP: "Free of charge", VAT: "VAT",
};
const NOTE_STATUS: Record<string, { label: string; tone: "neutral" | "info" | "success" | "warning" | "danger" }> = {
  OPEN: { label: "Unused", tone: "info" },
  APPLIED: { label: "Used", tone: "success" },
  VOID: { label: "Void", tone: "neutral" },
};

export default async function PlatformInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { ctx, perms } = await requireAdminPage(adminRoutes.invoice(id));
  let inv;
  try {
    inv = await adminGetPlatformInvoiceDetail({ id });
  } catch (e) {
    if ((e as { code?: string }).code === "NOT_FOUND") notFound();
    throw e;
  }
  const blocker = editBlocker(inv);
  const open = inv.status === "OPEN" || inv.status === "PAST_DUE";
  const notesHere = inv.creditNotes.filter((n) => n.appliedHere);
  const notesOpen = inv.creditNotes.filter((n) => !n.appliedHere && n.status === "OPEN");

  return (
    <AdminFrame
      section="money"
      type="record"
      crumbs={[{ label: "Platform invoices", href: adminRoutes.platformInvoices }, { label: inv.number }]}
      eyebrow={inv.consoleMade ? "One-off invoice" : "Renewal invoice"}
      title={inv.number}
      status={<Chip table={PLATFORM_INVOICE_STATUS} value={inv.status} />}
      description={<CopyId id={inv.id} label="invoice id" />}
      actions={
        perms.money ? (
          <span className="flex flex-wrap justify-end gap-1.5">
            {!blocker ? <EditInvoice inv={inv} /> : null}
            <InvoiceRowActions inv={{ id: inv.id, number: inv.number, status: inv.status, workspace: inv.workspace.name }} />
            {open && !inv.periodClosed ? <InvoiceActions invoice={{ id: inv.id, number: inv.number, totalCents: inv.totalCents }} /> : null}
          </span>
        ) : null
      }
    >
      {inv.periodClosed ? (
        <p role="status" className="border-border bg-muted/50 rounded-md border p-3 text-sm">
          Its month is closed, so it can&apos;t be edited, re-issued or voided. Correct it with a credit note from the workspace&apos;s Billing tab.
        </p>
      ) : null}

      <PageSection title="Invoice" description={perms.money && blocker && inv.status !== "VOID" && inv.status !== "PAID" ? `Can't be edited: ${blocker}` : undefined}>
        <PropertyList>
          <PropertyRow label="Workspace"><WsLink ws={inv.workspace} tab="billing" /></PropertyRow>
          <PropertyRow label="Subtotal"><Rand cents={inv.subtotalCents} /></PropertyRow>
          <PropertyRow label="Discount"><Rand cents={inv.discountCents} dash /></PropertyRow>
          <PropertyRow label="Credit"><Rand cents={inv.creditCents} dash /></PropertyRow>
          <PropertyRow label="VAT"><Rand cents={inv.vatCents} dash /></PropertyRow>
          <PropertyRow label="Total"><Rand cents={inv.totalCents} /></PropertyRow>
          <PropertyRow label="Paid"><Rand cents={inv.paidCents} dash /></PropertyRow>
          <PropertyRow label="Still owed"><Rand cents={inv.balanceCents} dash /></PropertyRow>
          <PropertyRow label="Issued"><Day iso={inv.issuedAt} ctx={ctx} /></PropertyRow>
          <PropertyRow label="Due"><Day iso={inv.dueAt} ctx={ctx} /></PropertyRow>
          <PropertyRow label="Paid on"><Day iso={inv.paidAt} ctx={ctx} />{inv.paidVia ? ` · ${String(inv.paidVia).toLowerCase()}` : ""}</PropertyRow>
          <PropertyRow label="PDF">{inv.status === "DRAFT" ? "Once issued" : <a className="hover:underline" href={`/api/billing/invoices/${inv.id}/pdf`}>Download</a>}</PropertyRow>
        </PropertyList>
      </PageSection>

      <PageSection title="Lines">
        <MiniTable
          label="Lines"
          headers={["Description", "Kind", "Qty", "Each", "Amount"]}
          align={[undefined, undefined, "right", "right", "right"]}
          empty="No lines."
          rows={inv.lines.map((l) => ({
            key: l.id,
            cells: [
              l.discountCodeId ? <Link key="d" className="hover:underline" href={`${adminRoutes.redemptions}?discountCodeId=${l.discountCodeId}`}>{l.description}</Link> : l.description,
              LINE_KIND[l.kind] ?? l.kind,
              l.quantity,
              <Rand key="u" cents={l.unitPriceCents} />,
              <Rand key="a" cents={l.amountCents} />,
            ],
          }))}
        />
      </PageSection>

      <PageSection title="Card payments">
        <MiniTable
          label="Card payments"
          headers={["When", "Reference", "Status", "Amount", "Refunded", ""]}
          align={[undefined, undefined, undefined, "right", "right"]}
          empty="No card payments."
          rows={inv.payments.map((p) => {
            const refunded = p.refunds.filter((r) => r.status !== "FAILED").reduce((n, r) => n + r.amountCents, 0);
            return {
              key: p.id,
              cells: [
                <Day key="d" iso={p.at} ctx={ctx} time />,
                <Link key="r" className="font-mono text-xs hover:underline" href={adminRoutes.payment(p.id)}>{p.reference}</Link>,
                <Chip key="s" table={PAYMENT_STATUS} value={p.status} />,
                <Rand key="a" cents={p.amountCents} />,
                <span key="rf" className="flex flex-col items-end gap-0.5">
                  <Rand cents={refunded} dash />
                  {p.refunds.map((r) => <Chip key={r.id} table={REFUND_STATUS} value={r.status} />)}
                </span>,
                perms.refund && p.refundableCents > 0 ? <RefundButton key="b" payment={{ paymentId: p.id, refundableCents: p.refundableCents }} invoiceNumber={inv.number} /> : null,
              ],
            };
          })}
        />
      </PageSection>

      <PageSection title="Paid outside Nexa" description="Payments recorded by hand. Void one recorded by mistake; a renewal's needs a credit note instead.">
        <MiniTable
          label="Paid outside Nexa"
          headers={["Received", "Method", "Amount", "Reference", "Note", "State", ""]}
          align={[undefined, undefined, "right"]}
          empty="None recorded."
          rows={inv.offsitePayments.map((o) => ({
            key: o.id,
            muted: Boolean(o.voidedAt),
            cells: [
              <Day key="d" iso={o.receivedOn} ctx={ctx} />,
              String(o.method).toLowerCase().replace(/_/g, " "),
              <Rand key="a" cents={o.amountCents} />,
              o.reference ?? "—",
              o.note ?? "—",
              o.voidedAt ? `Voided${o.voidReason ? `: ${o.voidReason}` : ""}` : "Counts",
              perms.money && !o.voidedAt && inv.consoleMade && !inv.periodClosed ? (
                <VoidOffsitePayment key="v" payment={{ id: o.id, amountCents: o.amountCents, receivedOn: o.receivedOn, method: String(o.method) }} invoiceNumber={inv.number} />
              ) : null,
            ],
          }))}
        />
      </PageSection>

      <PageSection title="Credit notes" description="Those taken off this invoice, and the workspace's unused ones still waiting for its next invoice.">
        <MiniTable
          label="Credit notes"
          headers={["Issued", "Amount", "State", "Where", "Reason", ""]}
          align={[undefined, "right"]}
          empty="No credit notes."
          rows={[...notesHere, ...notesOpen].map((n) => ({
            key: n.id,
            muted: n.status === "VOID",
            cells: [
              <Day key="d" iso={n.createdAt} ctx={ctx} />,
              <Rand key="a" cents={n.amountCents} />,
              <StatusChip key="s" tone={NOTE_STATUS[n.status]?.tone ?? "neutral"}>{NOTE_STATUS[n.status]?.label ?? n.status}</StatusChip>,
              n.appliedHere ? "On this invoice" : "Waiting",
              <span key="r" className="line-clamp-2 text-xs">{n.reason}</span>,
              perms.money && n.status === "OPEN" ? <VoidCreditNote key="v" note={{ id: n.id, amountCents: n.amountCents, reason: n.reason }} /> : null,
            ],
          }))}
        />
      </PageSection>
    </AdminFrame>
  );
}
