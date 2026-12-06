"use client";

/**
 * The money screens' action dialogs (contracts/admin.md 4): fee invoice
 * void, change due date and mark paid outside Nexa; payout account hold
 * and release; a new plan price; retrying a payment event. Each shows what
 * changes, asks for a reason, and asks for typed confirmation when it
 * can't be undone.
 */

import * as React from "react";
import { Ban, CalendarClock, HandCoins, Lock, LockOpen, RotateCcw, RotateCw, Tag } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  adminAddTierPrice,
  adminAdjustFeeInvoice,
  adminHoldPayoutAccount,
  adminMarkFeeInvoicePaidOffsite,
  adminReleasePayoutAccount,
  adminRetryProviderEvent,
  adminVoidFeeInvoice,
} from "@/features/admin/console/money-actions";
import { adminRefundFeeInvoice } from "@/features/admin/billing-actions";
import { formatRand } from "@/features/courses/lib/billing-ui";

import { ActionDialog } from "../action-dialog";
import { actionOutcome, splitServerError } from "../action-result";
import { toActionPreview } from "../team/team-labels";
import { FILTER_SELECT } from "../filter-bar";
import { randToCents } from "./money-labels";

const today = () => new Date().toISOString().slice(0, 10);

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Fee invoices                                                              */
/* ------------------------------------------------------------------------- */

export interface FeeInvoiceFacts {
  id: string;
  number: string;
  status: string;
  totalCents: number;
  /** Paid online and outside Nexa so far. */
  paidCents: number;
  dueAt: string;
}

export function FeeInvoiceActions({ inv }: { inv: FeeInvoiceFacts }) {
  const open = inv.status === "OPEN" || inv.status === "DRAFT";
  if (!open) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <FeeDueDate inv={inv} />
      <MarkFeePaid inv={inv} />
      <VoidFee inv={inv} />
    </div>
  );
}

/**
 * Refund a paid fee invoice by card, all of it or part (billing.md section
 * 4, adminRefundFeeInvoice). The preview comes from A's dry run; above the
 * refund threshold it waits for a second admin. The payee's share is taken
 * from later payouts after a notice. Can't be undone.
 */
export function RefundFee({ inv }: { inv: { id: string; number: string; refundableCents: number } }) {
  const [amount, setAmount] = React.useState("");
  const cents = amount.trim() === "" ? undefined : randToCents(amount);
  const input = (reason: string, confirm?: string) => ({ invoiceId: inv.id, ...(cents != null ? { amountCents: cents } : {}), reason, ...(confirm ? { confirm } : {}) });
  if (inv.refundableCents <= 0) return null;
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant="outline">
          <RotateCcw aria-hidden className="size-4" /> Refund
        </Button>
      }
      destructive
      title={`Refund ${inv.number}`}
      description={`Only after an investigation. The money goes back to the card that paid, and the payee's share is taken from their later payouts after a notice of deduction. Up to ${formatRand(inv.refundableCents)} can be refunded.`}
      submitLabel="Refund"
      previewKey={amount}
      fields={
        <Field id="fee-refund" label="Amount (R, leave empty for everything refundable)">
          <Input id="fee-refund" inputMode="decimal" className="w-40" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
      }
      loadPreview={async () => {
        if (cents === null) return { error: "Enter an amount in rand, for example 250 or 99,50." };
        if (cents != null && cents > inv.refundableCents) return { error: `At most ${formatRand(inv.refundableCents)} can be refunded.` };
        const r = await adminRefundFeeInvoice({ ...input("Preview only"), dryRun: true });
        if (!r) return { error: "We couldn't reach the server." };
        if (r.serverError) return { error: splitServerError(r.serverError).message };
        const d = r.data as { preview?: Parameters<typeof toActionPreview>[0] } | undefined;
        const p = toActionPreview(d?.preview);
        return { ...p, undoable: false, undoHint: "A refund can't be taken back." };
      }}
      run={async (reason, confirm) => actionOutcome(await adminRefundFeeInvoice(input(reason, confirm)), `Refund of ${formatRand(cents ?? inv.refundableCents)} sent to the card.`)}
    />
  );
}

function FeeDueDate({ inv }: { inv: FeeInvoiceFacts }) {
  const [due, setDue] = React.useState(inv.dueAt.slice(0, 10));
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant="outline">
          <CalendarClock aria-hidden className="size-4" /> Change due date
        </Button>
      }
      title={`Change the due date of ${inv.number}`}
      description="For a family that agreed a later date with the workspace. Reminders follow the new date."
      submitLabel="Change due date"
      previewKey={due}
      fields={
        <Field id="fee-due" label="New due date">
          <Input id="fee-due" type="date" value={due} min={today()} onChange={(e) => setDue(e.target.value)} />
        </Field>
      }
      loadPreview={async () => {
        if (!due) return { error: "Pick a date." };
        if (due === inv.dueAt.slice(0, 10)) return { error: "That is the current due date." };
        return { changes: [{ label: "Due", before: inv.dueAt.slice(0, 10), after: due }], undoable: true, undoHint: "Change it back the same way.", warnings: [] };
      }}
      run={async (reason) => actionOutcome(await adminAdjustFeeInvoice({ id: inv.id, dueAt: due, reason }), `${inv.number} is now due ${due}.`)}
    />
  );
}

function MarkFeePaid({ inv }: { inv: FeeInvoiceFacts }) {
  const owing = Math.max(0, inv.totalCents - inv.paidCents);
  const [method, setMethod] = React.useState<"CASH" | "EFT" | "OTHER">("EFT");
  const [amount, setAmount] = React.useState((owing / 100).toFixed(2));
  const [on, setOn] = React.useState(today());
  const [ref, setRef] = React.useState("");
  const cents = randToCents(amount);
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant="outline">
          <HandCoins aria-hidden className="size-4" /> Mark paid outside Nexa
        </Button>
      }
      destructive
      title={`Record a payment on ${inv.number}`}
      description="For cash, EFT or another payment the family made straight to the workspace. Nexa takes no commission on it."
      submitLabel="Record payment"
      previewKey={[method, amount, on, ref].join("|")}
      fields={
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Method</span>
            <select className={FILTER_SELECT} value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
              <option value="EFT">EFT</option>
              <option value="CASH">Cash</option>
              <option value="OTHER">Other</option>
            </select>
          </label>
          <Field id="fee-amt" label="Amount (R)">
            <Input id="fee-amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <Field id="fee-on" label="Received on">
            <Input id="fee-on" type="date" value={on} max={today()} onChange={(e) => setOn(e.target.value)} />
          </Field>
          <Field id="fee-ref" label="Reference (optional)">
            <Input id="fee-ref" value={ref} maxLength={120} onChange={(e) => setRef(e.target.value)} />
          </Field>
        </div>
      }
      loadPreview={async () => {
        if (!cents || cents <= 0) return { error: "Enter the amount received, e.g. 1250.00." };
        if (!on) return { error: "Pick the day it was received." };
        const after = cents >= owing ? "paid" : `open, ${formatRand(owing - cents)} still owing`;
        return {
          changes: [
            { label: "Paid outside Nexa", before: null, after: `${formatRand(cents)} by ${method === "EFT" ? "EFT" : method === "CASH" ? "cash" : "other means"} on ${on}` },
            { label: "Invoice", before: `open, ${formatRand(owing)} owing`, after },
          ],
          undoable: false,
          undoHint: "It can be voided afterwards, which reopens the invoice, but the record stays in the audit log.",
          confirmText: inv.number,
          warnings: cents > owing ? [`That is ${formatRand(cents - owing)} more than is owing.`] : [],
        };
      }}
      run={async (reason, confirm) =>
        actionOutcome(await adminMarkFeeInvoicePaidOffsite({ id: inv.id, method, amountCents: cents ?? 0, receivedOn: on, reference: ref.trim() || null, reason, confirm }), `Payment recorded on ${inv.number}.`)
      }
    />
  );
}

function VoidFee({ inv }: { inv: FeeInvoiceFacts }) {
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant="outline">
          <Ban aria-hidden className="size-4" /> Void
        </Button>
      }
      destructive
      title={`Void ${inv.number}`}
      description="The family no longer owes it, and reminders stop. Use it for an invoice sent in error."
      submitLabel="Void invoice"
      loadPreview={async () => ({
        changes: [{ label: "Invoice", before: `${inv.status.toLowerCase()}, ${formatRand(inv.totalCents)}`, after: "void, nothing owing" }],
        undoable: false,
        undoHint: "A void invoice can't be reopened; the workspace sends a new one if needed.",
        confirmText: inv.number,
        warnings: inv.paidCents > 0 ? [`${formatRand(inv.paidCents)} was already paid on it. Voiding doesn't refund it.`] : [],
      })}
      run={async (reason, confirm) => actionOutcome(await adminVoidFeeInvoice({ id: inv.id, reason, confirm }), `${inv.number} voided.`)}
    />
  );
}

/* ------------------------------------------------------------------------- */
/* Payout accounts                                                           */
/* ------------------------------------------------------------------------- */

export function PayoutHoldAction({ account }: { account: { id: string; businessName: string; hold: { until: string | null; reason: string } | null } }) {
  const [until, setUntil] = React.useState("");
  if (account.hold) {
    return (
      <ActionDialog
        trigger={
          <Button type="button" size="sm" variant="outline">
            <LockOpen aria-hidden className="size-4" /> Release
          </Button>
        }
        title={`Release ${account.businessName}`}
        description="Payouts to this account start again from the next run."
        submitLabel="Release hold"
        loadPreview={async () => ({
          changes: [{ label: "Payouts", before: `held: ${account.hold?.reason ?? ""}`, after: "paid as usual" }],
          undoable: true,
          undoHint: "Hold it again.",
          warnings: [],
        })}
        run={async (reason) => actionOutcome(await adminReleasePayoutAccount({ payoutAccountId: account.id, reason }), `${account.businessName} released.`)}
      />
    );
  }
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant="outline">
          <Lock aria-hidden className="size-4" /> Hold
        </Button>
      }
      title={`Hold payouts to ${account.businessName}`}
      description="Parents can still pay; the money waits with Nexa until the hold ends. For a dispute, a chargeback or a fraud check."
      submitLabel="Hold payouts"
      previewKey={until}
      fields={
        <Field id="hold-until" label="Until (leave empty to hold until released)">
          <Input id="hold-until" type="date" value={until} min={today()} onChange={(e) => setUntil(e.target.value)} />
        </Field>
      }
      loadPreview={async () => ({
        changes: [{ label: "Payouts", before: "paid as usual", after: until ? `held until ${until}` : "held until released" }],
        undoable: true,
        undoHint: "Release it from this list.",
        warnings: [],
      })}
      run={async (reason) => actionOutcome(await adminHoldPayoutAccount({ payoutAccountId: account.id, until: until || null, reason }), `Payouts to ${account.businessName} held.`)}
    />
  );
}

/* ------------------------------------------------------------------------- */
/* Plan prices                                                               */
/* ------------------------------------------------------------------------- */

export function AddTierPrice({ tier }: { tier: { key: "CORE" | "PLUS" | "PRO"; name: string; priceCents: number | null; aiMarksPerStudent: number | null } }) {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const [price, setPrice] = React.useState(tier.priceCents != null ? (tier.priceCents / 100).toFixed(2) : "");
  const [marks, setMarks] = React.useState(String(tier.aiMarksPerStudent ?? 0));
  const [from, setFrom] = React.useState(tomorrow);
  const [name, setName] = React.useState(tier.name);
  const cents = randToCents(price);
  const marksN = /^\d+$/.test(marks) ? Number(marks) : null;
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant="outline">
          <Tag aria-hidden className="size-4" /> New price
        </Button>
      }
      destructive
      title={`New price for ${tier.name}`}
      description="Starts on a future date. Invoices already sent keep their price; the next ones use this."
      submitLabel="Set new price"
      previewKey={[price, marks, from, name].join("|")}
      fields={
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="tp-price" label="Price (R)">
            <Input id="tp-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </Field>
          <Field id="tp-marks" label="AI marks per learner">
            <Input id="tp-marks" inputMode="numeric" value={marks} onChange={(e) => setMarks(e.target.value)} />
          </Field>
          <Field id="tp-from" label="Starts on">
            <Input id="tp-from" type="date" value={from} min={tomorrow} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field id="tp-name" label="Name">
            <Input id="tp-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>
      }
      loadPreview={async () => {
        if (!cents) return { error: "Enter the new price, e.g. 149.00." };
        if (marksN === null) return { error: "Enter the AI marks as a whole number." };
        if (!from || from < tomorrow) return { error: "Pick a date from tomorrow on." };
        return {
          changes: [
            { label: "Price", before: tier.priceCents != null ? formatRand(tier.priceCents) : null, after: `${formatRand(cents)} from ${from}` },
            { label: "AI marks per learner", before: tier.aiMarksPerStudent != null ? String(tier.aiMarksPerStudent) : null, after: String(marksN) },
            ...(name.trim() !== tier.name ? [{ label: "Name", before: tier.name, after: name.trim() }] : []),
          ],
          undoable: false,
          undoHint: "Price rows are never edited. Before it starts, add another price from the same date to replace it.",
          confirmText: `${tier.key} ${cents}`,
          warnings: ["Every workspace on this plan is billed at the new price from its next bill after that date."],
        };
      }}
      run={async (reason, confirm) =>
        actionOutcome(
          await adminAddTierPrice({ key: tier.key, priceCents: cents ?? 0, aiMarksPerStudent: marksN ?? 0, name: name.trim() || undefined, activeFrom: from, reason, confirm }),
          `${tier.name} costs ${formatRand(cents ?? 0)} from ${from}.`,
        )
      }
    />
  );
}

/* ------------------------------------------------------------------------- */
/* Payment events                                                            */
/* ------------------------------------------------------------------------- */

export function RetryEvent({ event }: { event: { id: string; type: string; reference: string | null } }) {
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant="outline">
          <RotateCw aria-hidden className="size-4" /> Retry
        </Button>
      }
      title="Process this event again"
      description={`Runs the ${event.type} event${event.reference ? ` for ${event.reference}` : ""} through Nexa's handler again. Safe to repeat: work already done is skipped.`}
      submitLabel="Retry event"
      loadPreview={async () => ({ changes: [{ label: "Event", before: "not processed", after: "processed again now" }], undoable: false, undoHint: "Whatever the handler does (marking a payment paid, say) stays done.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminRetryProviderEvent({ id: event.id, reason }), (d) => `Event retried: ${String((d as { outcome?: unknown }).outcome ?? "done")}.`)}
    />
  );
}
