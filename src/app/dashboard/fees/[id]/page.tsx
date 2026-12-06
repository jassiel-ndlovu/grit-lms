/**
 * /dashboard/fees/[id]: one fee, for staff with fees.manage (a/ux/04 §6,
 * getFeeInvoice; billing.md Draft 1.19). What it's for, who it's paid to,
 * the card payments, cash or transfer payments (undo one recorded by
 * mistake), refunds and the discount. A tutor whose fees permission is
 * scoped sees fees on their own courses only; anything else is a 404.
 */

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Receipt } from "lucide-react";

import { StatusChip } from "@/components/shell/status-chip";
import { PageFrame, PageSection, PageTitle } from "@/components/shell/page-frame";
import { PropertyList, PropertyRow } from "@/components/ui/property-list";
import { isBillingEnabled } from "@/features/billing/errors";
import { ApplyCodeButton, FeeRowActions, VoidOffsiteButton } from "@/features/courses/components/fee-dialogs";
import { FEES_PATH } from "@/features/courses/components/fees-list";
import { formatRand } from "@/features/courses/lib/billing-ui";
import { feeChip } from "@/features/courses/lib/payouts-ui";
import { getFeeInvoice } from "@/features/payments/fee-queries";
import { getUserPreferences } from "@/features/users/preferences";
import { DEFAULT_TIME_ZONE, formatDate, resolveLocale, type DateContext } from "@/lib/datetime";
import { can, getViewer } from "@/lib/viewer";
import { needsScope } from "@/lib/viewer-core";

export const metadata = { title: "Fee" };

const METHOD: Record<string, string> = { CASH: "Cash", EFT: "Bank transfer", OTHER: "Other" };
const PAYMENT: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  PENDING: { label: "In progress", tone: "warning" },
  SUCCEEDED: { label: "Paid", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
  ABANDONED: { label: "Not finished", tone: "neutral" },
  REFUNDED: { label: "Refunded", tone: "neutral" },
  PARTIALLY_REFUNDED: { label: "Partly refunded", tone: "warning" },
};
const REFUND: Record<string, string> = { PENDING: "On its way", PROCESSED: "Refunded", FAILED: "Failed" };

function dayIn(iso: string | Date, ctx: DateContext): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ctx.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

export default async function FeePage({ params }: { params: Promise<{ id: string }> }) {
  if (!isBillingEnabled()) notFound();
  const viewer = await getViewer();
  if (!viewer) redirect("/auth");
  if (!viewer.workspace || !can(viewer, "fees.manage")) notFound();
  const { id } = await params;
  const [inv, prefs] = await Promise.all([getFeeInvoice({ id }).catch(() => null), getUserPreferences(viewer.user.id)]);
  if (!inv) notFound();

  const ctx: DateContext = { timeZone: prefs.timeZone ?? DEFAULT_TIME_ZONE, locale: resolveLocale(prefs.preferredLanguage) };
  const day = (iso: string | null) => (iso ? formatDate(new Date(iso), ctx, { day: "numeric", month: "short", year: "numeric" }) : "—");
  const chip = feeChip(inv.status as never, inv.paidVia as never, dayIn(inv.dueAt, ctx), dayIn(new Date(), ctx));
  const offsite = inv.offsitePayments;
  const canMark = can(viewer, "fees.markOffsite");

  return (
    <PageFrame
      type="record"
      breadcrumb={[{ label: "Fees", href: FEES_PATH }, { label: inv.number }]}
      status={<StatusChip tone={chip.tone}>{chip.label}</StatusChip>}
      actions={
        inv.status === "OPEN" && !inv.paymentInProgress ? (
          <div className="flex items-center gap-2">
            {/* Owners and admins only (applyFeeDiscount); one discount per fee. */}
            {!needsScope(viewer, "fees.manage") && !inv.discount && inv.learnerId ? (
              <ApplyCodeButton fee={{ id: inv.id, number: inv.number, learnerId: inv.learnerId, learnerName: inv.learnerName }} />
            ) : null}
            <FeeRowActions fee={{ id: inv.id, number: inv.number, learnerName: inv.learnerName, totalCents: inv.totalCents }} canMarkOffsite={canMark} />
          </div>
        ) : null
      }
    >
      <PageTitle
        icon={<Receipt />}
        eyebrow="Fee"
        title={`${inv.number} · ${inv.learnerName || "Student"}`}
        description={inv.paymentInProgress ? "A parent is paying this fee right now, so it can't be changed until that finishes." : undefined}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <PageSection title="Fee">
          <PropertyList>
            <PropertyRow label="Student">
              {inv.learnerId ? (
                <Link className="hover:underline" href={`/dashboard/students/${encodeURIComponent(inv.learnerId)}`}>
                  {inv.learnerName}
                </Link>
              ) : (
                inv.learnerName || "—"
              )}
            </PropertyRow>
            <PropertyRow label="Sent">{day(inv.issuedAt)}</PropertyRow>
            <PropertyRow label="Due">{day(inv.dueAt)}</PropertyRow>
            {inv.periodStart ? <PropertyRow label="Covers">{`${day(inv.periodStart)} to ${day(inv.periodEnd)}`}</PropertyRow> : null}
            <PropertyRow label="Paid">{inv.paidAt ? day(inv.paidAt) : "Not yet"}</PropertyRow>
          </PropertyList>
        </PageSection>
        <PageSection title="Paid to">
          <PropertyList>
            <PropertyRow label="Name">{inv.payee.name}</PropertyRow>
            <PropertyRow label="Account">{inv.payee.bankName ? `${inv.payee.bankName} ····${inv.payee.accountNumberLast4 ?? ""}` : "—"}</PropertyRow>
          </PropertyList>
        </PageSection>
      </div>

      <PageSection title="What it's for">
        <Table
          head={["Item", "Course", "Qty", "Amount"]}
          right={[2, 3]}
          rows={inv.lines.map((l) => ({
            key: l.id,
            cells: [l.description, l.courseName ?? "—", String(l.quantity), formatRand(l.amountCents)],
            muted: l.isDiscount,
          }))}
          foot={[
            ["Subtotal", formatRand(inv.subtotalCents)],
            ...(inv.discount ? [[`Discount${inv.discount.codes.length ? ` (${inv.discount.codes.join(", ")})` : ""}`, `−${formatRand(inv.discount.amountCents)}`] as [string, string]] : []),
            ["Total", formatRand(inv.totalCents)],
          ]}
        />
      </PageSection>

      <PageSection title="Card payments">
        <Table
          empty="No card payments."
          head={["Date", "Reference", "Status", "Amount", "To the payee"]}
          right={[3, 4]}
          rows={inv.payments.map((p) => ({
            key: p.paymentId,
            cells: [day(p.paidAt ?? p.createdAt), p.reference, <StatusChip key="s" tone={PAYMENT[p.status]?.tone ?? "neutral"}>{PAYMENT[p.status]?.label ?? p.status}</StatusChip>, formatRand(p.amountCents), formatRand(p.shareCents)],
          }))}
        />
      </PageSection>

      <PageSection title="Cash and transfer payments">
        <Table
          empty="None recorded."
          head={["Received", "How", "Reference and note", "Amount", ""]}
          right={[3]}
          rows={offsite.map((o) => ({
            key: o.id,
            muted: o.voidedAt != null,
            cells: [
              day(o.receivedOn),
              METHOD[o.method] ?? o.method,
              <span key="n" className="flex flex-col">
                {o.reference ? <span>{o.reference}</span> : null}
                <span className="text-muted-foreground text-xs">{o.note}</span>
                {o.voidedAt ? <span className="text-muted-foreground text-xs">Undone {day(o.voidedAt)}{o.voidReason ? `: ${o.voidReason}` : ""}</span> : null}
              </span>,
              formatRand(o.amountCents),
              !o.voidedAt && canMark ? <VoidOffsiteButton key="v" payment={{ id: o.id, amountCents: o.amountCents, feeNumber: inv.number }} /> : null,
            ],
          }))}
        />
      </PageSection>

      {inv.refunds.length ? (
        <PageSection title="Refunds">
          <Table
            head={["Date", "Reason", "Status", "Amount"]}
            right={[3]}
            rows={inv.refunds.map((r) => ({ key: r.id, cells: [day(r.processedAt ?? r.createdAt), r.reason ?? "—", REFUND[r.status] ?? r.status, formatRand(r.amountCents)] }))}
          />
        </PageSection>
      ) : null}
    </PageFrame>
  );
}

function Table({
  head,
  rows,
  right = [],
  foot = [],
  empty,
}: {
  head: string[];
  rows: Array<{ key: string; cells: React.ReactNode[]; muted?: boolean }>;
  right?: number[];
  foot?: Array<[string, string]>;
  empty?: string;
}) {
  if (rows.length === 0 && empty) return <p className="text-muted-foreground text-sm">{empty}</p>;
  const align = (i: number) => (right.includes(i) ? "text-right tabular-nums" : "");
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full min-w-[36rem] text-sm">
        <thead className="text-muted-foreground border-border border-b text-left text-xs">
          <tr>
            {head.map((h, i) => (
              <th key={i} className={`py-2 pr-3 font-medium ${align(i)}`}>
                {h || <span className="sr-only">Actions</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {rows.map((r) => (
            <tr key={r.key} className={r.muted ? "text-muted-foreground" : undefined}>
              {r.cells.map((c, i) => (
                <td key={i} className={`py-2 pr-3 align-top ${align(i)}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot.length ? (
          <tfoot className="border-border border-t">
            {foot.map(([label, value]) => (
              <tr key={label}>
                <td colSpan={head.length - 1} className="py-1.5 pr-3 text-right">
                  {label}
                </td>
                <td className="py-1.5 pr-3 text-right font-medium tabular-nums">{value}</td>
              </tr>
            ))}
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
