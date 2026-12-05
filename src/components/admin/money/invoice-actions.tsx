"use client";

/**
 * Console-made platform invoices (contracts/admin.md 4.2): create one for a
 * workspace, issue a draft, send an issued one, and void-and-re-issue. Each
 * shows what changes, asks for a reason and says whether it can be undone.
 */

import * as React from "react";
import { FilePlus2, Plus, RefreshCcw, Send, Stamp, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminCreatePlatformInvoice, adminIssuePlatformInvoice, adminReissuePlatformInvoice, adminSendPlatformInvoice } from "@/features/admin/console/money-actions";
import { formatRand } from "@/features/courses/lib/billing-ui";

import { ActionDialog } from "../action-dialog";
import { actionOutcome } from "../action-result";
import { emptyLine, invoiceActionsFor, LINE_KIND, linesTotal, readLines, type LineDraft, type LineKind } from "./invoice-labels";

const small = (icon: React.ReactNode, text: string) => (
  <Button type="button" size="sm" variant="outline">
    {icon} {text}
  </Button>
);

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const endOfDaySa = (day: string) => `${day}T23:59:59+02:00`;

export function CreatePlatformInvoice({ workspace }: { workspace: { id: string; name: string } }) {
  const [lines, setLines] = React.useState<LineDraft[]>([emptyLine()]);
  const [due, setDue] = React.useState(inDays(7));
  const [issue, setIssue] = React.useState(false);
  // One id per dialog, so a double submit makes one invoice.
  const [requestId] = React.useState(() => crypto.randomUUID());
  const read = readLines(lines);
  const set = (i: number, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <ActionDialog
      trigger={small(<FilePlus2 aria-hidden className="size-4" />, "New invoice")}
      title={`New invoice for ${workspace.name}`}
      description="For a one-off charge, like set-up help or a catch-up. Paying it doesn't start a billing period. Prices are before VAT; VAT is added if Nexa is registered."
      submitLabel={issue ? "Create and issue" : "Save as draft"}
      previewKey={JSON.stringify({ lines, due, issue })}
      fields={
        <div className="flex flex-col gap-3">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium">Lines</legend>
            {lines.map((l, i) => (
              <div key={i} className="grid grid-cols-[1fr_4rem_6rem_auto] items-end gap-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`ln-d-${i}`} className="text-xs">Description</Label>
                  <Input id={`ln-d-${i}`} maxLength={200} value={l.description} onChange={(e) => set(i, { description: e.target.value })} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`ln-q-${i}`} className="text-xs">Qty</Label>
                  <Input id={`ln-q-${i}`} inputMode="numeric" value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`ln-p-${i}`} className="text-xs">Each, R</Label>
                  <Input id={`ln-p-${i}`} inputMode="decimal" value={l.unitRand} onChange={(e) => set(i, { unitRand: e.target.value })} />
                </div>
                <Button type="button" size="icon" variant="ghost" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                  <Trash2 aria-hidden className="size-4" />
                </Button>
                <label className="text-muted-foreground col-span-4 flex items-center gap-2 text-xs">
                  Kind
                  <select className="border-input bg-background h-7 rounded-md border px-1 text-xs" value={l.kind} onChange={(e) => set(i, { kind: e.target.value as LineKind | "" })}>
                    <option value="">Other</option>
                    {(Object.keys(LINE_KIND) as LineKind[]).map((k) => <option key={k} value={k}>{LINE_KIND[k]}</option>)}
                  </select>
                </label>
              </div>
            ))}
            <Button type="button" size="sm" variant="ghost" className="self-start" disabled={lines.length >= 50} onClick={() => setLines((ls) => [...ls, emptyLine()])}>
              <Plus aria-hidden className="size-4" /> Add a line
            </Button>
          </fieldset>
          <div className="flex flex-col gap-1">
            <Label htmlFor="inv-due">Due on</Label>
            <Input id="inv-due" type="date" min={inDays(0)} value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={issue} onChange={(e) => setIssue(e.target.checked)} /> Issue it now (otherwise it stays a draft you can check first)
          </label>
        </div>
      }
      loadPreview={async () => {
        if ("error" in read) return { error: read.error };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due < inDays(0)) return { error: "Pick a due date from today on." };
        return {
          changes: [
            { label: "Invoice", before: null, after: `${read.lines.length} ${read.lines.length === 1 ? "line" : "lines"}, ${formatRand(linesTotal(read.lines))} before VAT` },
            { label: "Status", before: null, after: issue ? "issued, due " + due : "draft" },
          ],
          undoable: true,
          undoHint: issue ? "Void it from its invoice page while unpaid; its number stays used." : "Issue or void the draft later.",
          warnings: issue ? ["Issuing gives it the next invoice number and makes it payable."] : [],
        };
      }}
      run={async (reason) =>
        "error" in read
          ? { error: read.error }
          : actionOutcome(
              await adminCreatePlatformInvoice({ workspaceId: workspace.id, dueAt: endOfDaySa(due), lines: read.lines, issue, reason, requestId }),
              (d) => `${d.number} ${d.status === "OPEN" ? "issued" : "saved as a draft"}, ${formatRand(d.totalCents)}.`,
            )
      }
    />
  );
}

type Inv = { id: string; number: string; status: string; workspace: string };

export function IssueInvoice({ inv }: { inv: Inv }) {
  return (
    <ActionDialog
      trigger={small(<Stamp aria-hidden className="size-4" />, "Issue")}
      title={`Issue ${inv.number}`}
      description={`${inv.workspace} can then see and pay it. It keeps today's VAT and invoice details.`}
      submitLabel="Issue invoice"
      loadPreview={async () => ({ changes: [{ label: inv.number, before: "draft", after: "issued" }], undoable: true, undoHint: "Void it while unpaid.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminIssuePlatformInvoice({ id: inv.id, reason }), `${inv.number} is issued.`)}
    />
  );
}

export function SendInvoice({ inv }: { inv: Inv }) {
  const [to, setTo] = React.useState("");
  const ok = !to.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim());
  return (
    <ActionDialog
      trigger={small(<Send aria-hidden className="size-4" />, "Send")}
      title={`Email ${inv.number}`}
      description={`Sends the invoice to ${inv.workspace}'s billing contacts, or to one address you give.`}
      submitLabel="Send invoice"
      previewKey={to}
      fields={
        <div className="flex flex-col gap-1">
          <Label htmlFor={`send-${inv.id}`}>Send to (optional)</Label>
          <Input id={`send-${inv.id}`} type="email" placeholder="The workspace's billing contacts" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      }
      loadPreview={async () => (ok ? { changes: [{ label: inv.number, before: null, after: `emailed to ${to.trim() || "the billing contacts"}` }], undoable: false, undoHint: "An email can't be unsent.", warnings: [] } : { error: "Enter an email address, or leave it empty." })}
      run={async (reason) => actionOutcome(await adminSendPlatformInvoice({ id: inv.id, ...(to.trim() ? { to: to.trim() } : {}), reason }), "Invoice sent.")}
    />
  );
}

export function ReissueInvoice({ inv }: { inv: Inv }) {
  const [due, setDue] = React.useState("");
  return (
    <ActionDialog
      trigger={small(<RefreshCcw aria-hidden className="size-4" />, "Re-issue")}
      title={`Void and re-issue ${inv.number}`}
      description="Voids this invoice and issues an exact copy with the next number: same lines, period and credit notes. Use it when the details on the invoice were wrong."
      submitLabel="Void and re-issue"
      destructive
      previewKey={due}
      fields={
        <div className="flex flex-col gap-1">
          <Label htmlFor={`re-due-${inv.id}`}>New due date (optional)</Label>
          <Input id={`re-due-${inv.id}`} type="date" min={inDays(0)} value={due} onChange={(e) => setDue(e.target.value)} />
        </div>
      }
      loadPreview={async () => ({
        changes: [
          { label: inv.number, before: inv.status.toLowerCase().replace("_", " "), after: "void" },
          { label: "New invoice", before: null, after: `next number${due ? `, due ${due}` : ", same due date"}` },
        ],
        undoable: false,
        undoHint: "The old number stays void; void the new one if this was a mistake.",
        confirmText: inv.number,
        warnings: [],
      })}
      run={async (reason, confirm) =>
        actionOutcome(await adminReissuePlatformInvoice({ id: inv.id, ...(due ? { dueAt: endOfDaySa(due) } : {}), reason, confirm, requestId: crypto.randomUUID() }), (d) => `Re-issued as ${d.newNumber}.`)
      }
    />
  );
}

/** The actions a platform invoice's status allows, for a list row or its page. */
export function InvoiceRowActions({ inv }: { inv: Inv }) {
  const can = invoiceActionsFor(inv.status);
  if (!can.issue && !can.send && !can.reissue) return null;
  return (
    <span className="flex flex-wrap justify-end gap-1.5">
      {can.issue ? <IssueInvoice inv={inv} /> : null}
      {can.send ? <SendInvoice inv={inv} /> : null}
      {can.reissue ? <ReissueInvoice inv={inv} /> : null}
    </span>
  );
}
