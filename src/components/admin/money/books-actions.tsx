"use client";

/**
 * Books dialogs (contracts/admin.md 8.8a): settlement check items, running
 * a day's check, freezing revenue months, closing and reopening months, and
 * VAT details. Each shows what changes, asks for a reason, and says whether
 * it can be undone; closing, reopening and VAT changes need typed
 * confirmation.
 */

import * as React from "react";
import { CalendarCheck, CheckCheck, Lock, LockOpen, Play, ReceiptText, RotateCcw, Snowflake } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  adminBackfillRevenue,
  adminClosePeriod,
  adminReopenPeriod,
  adminReopenReconciliationItem,
  adminResolveReconciliationItem,
  adminRunReconciliation,
  adminSetTaxSettings,
  adminSetWorkspaceTaxDetails,
} from "@/features/admin/console/books-actions";

import { ActionDialog } from "../action-dialog";
import { actionOutcome } from "../action-result";
import { bpsPercent, isVatNumber, monthsBetween, percentToBps } from "./books-labels";

const small = (icon: React.ReactNode, text: string) => (
  <Button type="button" size="sm" variant="outline">
    {icon} {text}
  </Button>
);

const monthWords = (m: string) => new Intl.DateTimeFormat("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));

export function ResolveSettlementItem({ item }: { item: { id: string; reference: string; kind: string } }) {
  const [note, setNote] = React.useState("");
  return (
    <ActionDialog
      trigger={small(<CheckCheck aria-hidden className="size-4" />, "Resolve")}
      title={`Resolve ${item.reference}`}
      description="Say what you found and what was done about it. The note stays on the item."
      submitLabel="Mark resolved"
      previewKey={note}
      fields={
        <div className="flex flex-col gap-1">
          <Label htmlFor={`res-${item.id}`}>What was done</Label>
          <Textarea id={`res-${item.id}`} rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      }
      loadPreview={async () =>
        note.trim().length < 3
          ? { error: "Say what was done, in at least 3 characters." }
          : { changes: [{ label: item.reference, before: "open", after: "resolved" }], undoable: true, undoHint: "Reopen it from this list.", warnings: [] }
      }
      run={async (reason) => actionOutcome(await adminResolveReconciliationItem({ id: item.id, note: note.trim(), reason }), "Resolved.")}
    />
  );
}

export function ReopenSettlementItem({ item }: { item: { id: string; reference: string } }) {
  return (
    <ActionDialog
      trigger={small(<RotateCcw aria-hidden className="size-4" />, "Reopen")}
      title={`Reopen ${item.reference}`}
      description="It goes back on the open list. The earlier note is kept in the audit log."
      submitLabel="Reopen"
      loadPreview={async () => ({ changes: [{ label: item.reference, before: "resolved", after: "open" }], undoable: true, undoHint: "Resolve it again.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminReopenReconciliationItem({ id: item.id, reason }), "Reopened.")}
    />
  );
}

/** Checks one ended day's card payments against the provider's list. */
export function RunSettlementCheck({ latestDay }: { latestDay: string }) {
  const [day, setDay] = React.useState(latestDay);
  return (
    <ActionDialog
      trigger={small(<Play aria-hidden className="size-4" />, "Check a day")}
      title="Check a day's payments"
      description="Compares that day's card payments with the payment provider's list and adds anything that differs. The nightly check covers the last two days; use this for older days."
      submitLabel="Run the check"
      previewKey={day}
      fields={
        <div className="flex flex-col gap-1">
          <Label htmlFor="settle-day">Day</Label>
          <Input id="settle-day" type="date" max={latestDay} value={day} onChange={(e) => setDay(e.target.value)} />
        </div>
      }
      loadPreview={async () =>
        !/^\d{4}-\d{2}-\d{2}$/.test(day) || day > latestDay
          ? { error: "Pick a day that has ended." }
          : { changes: [{ label: "Payments checked", before: null, after: day }], undoable: true, undoHint: "It only adds items to review; resolve any that are fine.", warnings: [] }
      }
      run={async (reason) => actionOutcome(await adminRunReconciliation({ day, reason }), (d) => (d.found ? `${d.found} ${d.found === 1 ? "difference" : "differences"} found, ${d.new} new.` : "Everything matched."))}
    />
  );
}

/** Freezes live months so later invoice changes don't move them. */
export function FreezeRevenue({ liveMonths }: { liveMonths: string[] }) {
  const [from, setFrom] = React.useState(liveMonths[0] ?? "");
  const [to, setTo] = React.useState(liveMonths[liveMonths.length - 1] ?? "");
  const months = from && to ? monthsBetween(from, to) : [];
  return (
    <ActionDialog
      trigger={small(<Snowflake aria-hidden className="size-4" />, "Freeze months")}
      title="Freeze revenue months"
      description="Saves each month's figures as they are now, so later invoice changes don't move them. Months already frozen are left as they are. The month in progress can't be frozen."
      submitLabel="Freeze months"
      destructive
      previewKey={`${from}:${to}`}
      fields={
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="freeze-from">From</Label>
            <Input id="freeze-from" type="month" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="freeze-to">To</Label>
            <Input id="freeze-to" type="month" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
      }
      loadPreview={async () =>
        !months.length
          ? { error: "Pick a start month on or before the end month." }
          : months.length > 36
            ? { error: "At most 36 months at a time." }
            : {
                changes: [{ label: "Months frozen", before: "computed live", after: months.length === 1 ? monthWords(months[0]) : `${monthWords(months[0])} to ${monthWords(months[months.length - 1])}` }],
                undoable: false,
                undoHint: "Frozen months are never recomputed.",
                confirmText: `${from} ${to}`,
                warnings: [],
              }
      }
      run={async (reason) => actionOutcome(await adminBackfillRevenue({ from, to, reason }), (d) => (d.months.length ? `${d.months.length} ${d.months.length === 1 ? "month" : "months"} frozen.` : "Those months were already frozen."))}
    />
  );
}

export function ClosePeriod({ month }: { month: string }) {
  return (
    <ActionDialog
      trigger={small(<Lock aria-hidden className="size-4" />, "Close")}
      title={`Close ${monthWords(month)}`}
      description="Invoices issued this month can no longer be edited, re-issued or voided. Corrections go on a credit note in a later month."
      submitLabel="Close the month"
      destructive
      loadPreview={async () => ({ changes: [{ label: monthWords(month), before: "open", after: "closed" }], undoable: true, undoHint: "A Super admin can reopen it, with a reason.", confirmText: month, warnings: [] })}
      run={async (reason, confirm) => actionOutcome(await adminClosePeriod({ month, reason, confirm }), `${monthWords(month)} is closed.`)}
    />
  );
}

export function ReopenPeriod({ month }: { month: string }) {
  return (
    <ActionDialog
      trigger={small(<LockOpen aria-hidden className="size-4" />, "Reopen")}
      title={`Reopen ${monthWords(month)}`}
      description="Its invoices can be edited, re-issued and voided again. Reports already sent from this month may no longer match."
      submitLabel="Reopen the month"
      destructive
      loadPreview={async () => ({ changes: [{ label: monthWords(month), before: "closed", after: "open" }], undoable: true, undoHint: "Close it again here.", confirmText: month, warnings: ["The accountant may need to know: figures for this month can change."] })}
      run={async (reason, confirm) => actionOutcome(await adminReopenPeriod({ month, reason, confirm }), `${monthWords(month)} is open again.`)}
    />
  );
}

type TaxSettings = { vatRegistered: boolean; vatNumber: string | null; vatRateBps: number; legalName: string | null; address: string | null };

export function EditTaxSettings({ settings }: { settings: TaxSettings }) {
  const [registered, setRegistered] = React.useState(settings.vatRegistered);
  const [vatNumber, setVatNumber] = React.useState(settings.vatNumber ?? "");
  const [rate, setRate] = React.useState(String(settings.vatRateBps / 100));
  const [legalName, setLegalName] = React.useState(settings.legalName ?? "");
  const [address, setAddress] = React.useState(settings.address ?? "");
  const bps = percentToBps(rate);
  const after = { vatRegistered: registered, vatNumber: vatNumber.trim() || null, vatRateBps: bps ?? settings.vatRateBps, legalName: legalName.trim() || null, address: address.trim() || null };
  const show = (v: string | null) => v ?? null;
  return (
    <ActionDialog
      trigger={small(<ReceiptText aria-hidden className="size-4" />, "Change VAT details")}
      title="Change VAT and invoice details"
      description="Applies to invoices issued from now on. Invoices already issued keep the details they were issued with."
      submitLabel="Save VAT details"
      destructive
      previewKey={JSON.stringify(after)}
      fields={
        <div className="flex flex-col gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={registered} onChange={(e) => setRegistered(e.target.checked)} /> Nexa is registered for VAT
          </label>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="vat-number">VAT number</Label>
              <Input id="vat-number" inputMode="numeric" value={vatNumber} onChange={(e) => setVatNumber(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="vat-rate">Rate, %</Label>
              <Input id="vat-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="vat-legal">Legal name</Label>
            <Input id="vat-legal" maxLength={200} value={legalName} onChange={(e) => setLegalName(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="vat-address">Address</Label>
            <Textarea id="vat-address" rows={3} maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
        </div>
      }
      loadPreview={async () => {
        if (bps === null) return { error: "Enter the rate as a percentage from 0 to 50, like 15." };
        if (after.vatNumber && !isVatNumber(after.vatNumber)) return { error: "A VAT number is 10 digits starting with 4." };
        if (registered && (!after.vatNumber || !after.legalName || !after.address)) return { error: "To register for VAT, fill in the VAT number, legal name and address." };
        const changes = [
          { label: "Registered for VAT", before: settings.vatRegistered ? "yes" : "no", after: registered ? "yes" : "no" },
          { label: "VAT number", before: show(settings.vatNumber), after: after.vatNumber },
          { label: "Rate", before: bpsPercent(settings.vatRateBps), after: bpsPercent(after.vatRateBps) },
          { label: "Legal name", before: show(settings.legalName), after: after.legalName },
          { label: "Address", before: show(settings.address), after: after.address },
        ].filter((c) => c.before !== c.after);
        if (!changes.length) return { error: "Nothing has changed yet." };
        const vatChanged = registered !== settings.vatRegistered || after.vatRateBps !== settings.vatRateBps;
        return {
          changes,
          undoable: true,
          undoHint: "Change them back here. Invoices issued in between keep these details.",
          confirmText: `VAT ${after.vatRateBps}`,
          warnings: vatChanged ? ["The new VAT applies from today."] : [],
        };
      }}
      run={async (reason, confirm) => actionOutcome(await adminSetTaxSettings({ ...after, reason, confirm }), "VAT details saved.")}
    />
  );
}

type TaxParty = { legalName: string | null; address: string | null; vatNumber: string | null };

/** The workspace's details on its tax invoices. An emptied field is cleared. */
export function EditWorkspaceTaxDetails({ workspace, current }: { workspace: { id: string; name: string }; current: TaxParty }) {
  const [legalName, setLegalName] = React.useState(current.legalName ?? "");
  const [address, setAddress] = React.useState(current.address ?? "");
  const [vatNumber, setVatNumber] = React.useState(current.vatNumber ?? "");
  const next: TaxParty = { legalName: legalName.trim() || null, address: address.trim() || null, vatNumber: vatNumber.trim() || null };
  // Send only what changed: a field left out is kept, null clears it.
  const input = Object.fromEntries((Object.keys(next) as (keyof TaxParty)[]).filter((k) => next[k] !== current[k]).map((k) => [k, next[k]])) as Partial<TaxParty>;
  const LABEL: Record<keyof TaxParty, string> = { legalName: "Legal name", address: "Address", vatNumber: "VAT number" };
  return (
    <ActionDialog
      trigger={small(<CalendarCheck aria-hidden className="size-4" />, "Invoice details")}
      title={`${workspace.name}'s details on invoices`}
      description="The legal name, address and VAT number on its tax invoices from now on. Invoices already issued keep the details they had."
      submitLabel="Save details"
      previewKey={JSON.stringify(input)}
      fields={
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="ws-legal">Legal name</Label>
            <Input id="ws-legal" maxLength={200} value={legalName} onChange={(e) => setLegalName(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ws-address">Address</Label>
            <Textarea id="ws-address" rows={3} maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ws-vat">VAT number</Label>
            <Input id="ws-vat" inputMode="numeric" value={vatNumber} onChange={(e) => setVatNumber(e.target.value)} />
          </div>
        </div>
      }
      loadPreview={async () => {
        if (next.vatNumber && !isVatNumber(next.vatNumber)) return { error: "A VAT number is 10 digits starting with 4." };
        const keys = Object.keys(input) as (keyof TaxParty)[];
        if (!keys.length) return { error: "Nothing has changed yet." };
        return { changes: keys.map((k) => ({ label: LABEL[k], before: current[k], after: next[k] })), undoable: true, undoHint: "Change them again here. Invoices already issued keep their details.", warnings: [] };
      }}
      run={async (reason) => actionOutcome(await adminSetWorkspaceTaxDetails({ workspaceId: workspace.id, ...input, reason }), "Invoice details saved.")}
    />
  );
}
