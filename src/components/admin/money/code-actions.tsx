"use client";

/**
 * Discount code edit and reactivate, and a workspace's usage caps
 * (contracts/admin.md 4.1, 4.6). A used code keeps its value; limits, end
 * date and description can still change.
 */

import * as React from "react";
import { Gauge, Pencil, Power } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminReactivateDiscountCode, adminSetUsageCap, adminUpdateDiscountCode } from "@/features/admin/console/money-actions";

import { ActionDialog } from "../action-dialog";
import { actionOutcome } from "../action-result";
import { percentToBps } from "./books-labels";
import { capWords, METER_LABEL, meterLabel, readLimit, readMeterCap, type Meter } from "./invoice-labels";
import { randToCents } from "./money-labels";

const small = (icon: React.ReactNode, text: string) => (
  <Button type="button" size="sm" variant="outline">
    {icon} {text}
  </Button>
);

type Code = {
  id: string; code: string; description: string; kind: string; percentBps: number | null; amountCents: number | null;
  endsAt: string | null; maxRedemptions: number | null; redemptions: number;
};

const valueText = (c: { kind: string; percentBps: number | null; amountCents: number | null }) =>
  c.kind === "PERCENT" ? `${(c.percentBps ?? 0) / 100}%` : `R${((c.amountCents ?? 0) / 100).toFixed(2)}`;

export function EditDiscountCode({ code }: { code: Code }) {
  const [description, setDescription] = React.useState(code.description);
  const [endsOn, setEndsOn] = React.useState(code.endsAt ? code.endsAt.slice(0, 10) : "");
  const [max, setMax] = React.useState(code.maxRedemptions === null ? "" : String(code.maxRedemptions));
  const [value, setValue] = React.useState(code.kind === "PERCENT" ? String((code.percentBps ?? 0) / 100) : ((code.amountCents ?? 0) / 100).toFixed(2));
  const used = code.redemptions > 0;

  type Built = { error: string } | { patch: Record<string, unknown>; changes: { label: string; before: string | null; after: string | null }[] };
  const build = (): Built => {
    const patch: Record<string, unknown> = {};
    const changes: { label: string; before: string | null; after: string | null }[] = [];
    if (description.trim() !== code.description) {
      if (!description.trim()) return { error: "Add a description." };
      patch.description = description.trim();
      changes.push({ label: "Description", before: code.description, after: description.trim() });
    }
    const oldEnd = code.endsAt ? code.endsAt.slice(0, 10) : "";
    if (endsOn !== oldEnd) {
      patch.endsAt = endsOn ? `${endsOn}T23:59:59Z` : null;
      changes.push({ label: "Ends", before: oldEnd || "never", after: endsOn || "never" });
    }
    const lim = readLimit(max);
    if ("error" in lim) return { error: lim.error };
    if (lim.value !== code.maxRedemptions) {
      if (lim.value !== null && lim.value < code.redemptions) return { error: `It has already been used ${code.redemptions} times.` };
      patch.maxRedemptions = lim.value;
      changes.push({ label: "Uses allowed", before: code.maxRedemptions === null ? "no limit" : String(code.maxRedemptions), after: lim.value === null ? "no limit" : String(lim.value) });
    }
    if (!used) {
      if (code.kind === "PERCENT") {
        const bps = percentToBps(value);
        if (bps === null || bps < 1 || bps > 10_000) return { error: "Enter a percentage from 0.01 to 100." };
        if (bps !== code.percentBps) { patch.percentBps = bps; changes.push({ label: "Discount", before: valueText(code), after: `${bps / 100}%` }); }
      } else {
        const cents = randToCents(value);
        if (cents === null || cents <= 0) return { error: "Enter an amount in rand above zero." };
        if (cents !== code.amountCents) { patch.amountCents = cents; changes.push({ label: "Discount", before: valueText(code), after: `R${(cents / 100).toFixed(2)}` }); }
      }
    }
    if (!changes.length) return { error: "Nothing has changed yet." };
    return { patch, changes };
  };
  const b = build();

  return (
    <ActionDialog
      trigger={small(<Pencil aria-hidden className="size-4" />, "Edit")}
      title={`Edit ${code.code}`}
      description={used ? `It has been used ${code.redemptions} ${code.redemptions === 1 ? "time" : "times"}, so its value is fixed. Make a new code for a different discount.` : "Not used yet, so everything can change."}
      submitLabel="Save code"
      previewKey={JSON.stringify([description, endsOn, max, value])}
      fields={
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`cd-desc-${code.id}`}>Description</Label>
            <Input id={`cd-desc-${code.id}`} maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`cd-end-${code.id}`}>Last day (empty: no end)</Label>
              <Input id={`cd-end-${code.id}`} type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`cd-max-${code.id}`}>Uses allowed (empty: no limit)</Label>
              <Input id={`cd-max-${code.id}`} inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} />
            </div>
          </div>
          {used ? null : (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`cd-val-${code.id}`}>{code.kind === "PERCENT" ? "Discount, %" : "Discount, R"}</Label>
              <Input id={`cd-val-${code.id}`} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
            </div>
          )}
        </div>
      }
      loadPreview={async () => ("error" in b ? { error: b.error } : { changes: b.changes, undoable: true, undoHint: "Edit it back here. Discounts already given stay as they were.", warnings: [] })}
      run={async (reason) => ("error" in b ? { error: b.error } : actionOutcome(await adminUpdateDiscountCode({ id: code.id, ...b.patch, reason }), `${code.code} saved.`))}
    />
  );
}

export function ReactivateDiscountCode({ code }: { code: { id: string; code: string } }) {
  return (
    <ActionDialog
      trigger={small(<Power aria-hidden className="size-4" />, "Turn on")}
      title={`Turn ${code.code} back on`}
      description="Workspaces can use it again, within its dates and limits."
      submitLabel="Turn on"
      loadPreview={async () => ({ changes: [{ label: code.code, before: "off", after: "on" }], undoable: true, undoHint: "Turn it off again from this list.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminReactivateDiscountCode({ id: code.id, reason }), `${code.code} is on.`)}
    />
  );
}

export function SetUsageCap({ workspace, cap }: { workspace: { id: string; name: string }; cap: { meter: Meter; limitQuantity: number | null; hardStop: boolean; until: string | null } }) {
  const spend = cap.meter === "AI_SPEND_CENTS";
  const shown = (n: number | null) => (n === null ? "" : spend ? (n / 100).toFixed(2) : String(n));
  const [limit, setLimit] = React.useState(shown(cap.limitQuantity));
  const [hardStop, setHardStop] = React.useState(cap.hardStop);
  const [until, setUntil] = React.useState(cap.until ? cap.until.slice(0, 10) : "");
  const read = readMeterCap(cap.meter, limit);
  const words = (n: number | null, stop: boolean, end: string) => (n === null ? "no cap from Nexa" : `${capWords(cap.meter, n)}, ${stop ? "stops" : "warns"} at the cap${end ? `, until ${end}` : ""}`);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <ActionDialog
      trigger={small(<Gauge aria-hidden className="size-4" />, "Set cap")}
      title={`${meterLabel(cap.meter)} cap for ${workspace.name}`}
      description="Nexa's cap replaces the workspace's own for this service, even while billing is off. A warning cap only alerts; a stopping cap blocks more use until the next billing period. Leave the amount empty to remove Nexa's cap."
      submitLabel="Save cap"
      previewKey={`${limit}:${hardStop}:${until}`}
      fields={
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`cap-${cap.meter}`}>{spend ? "Cap per billing period, in rand" : `Cap, in ${METER_LABEL[cap.meter].unit}`} (empty: no cap)</Label>
            <Input id={`cap-${cap.meter}`} inputMode={spend ? "decimal" : "numeric"} value={limit} onChange={(e) => setLimit(e.target.value)} />
            {cap.meter === "STORAGE_MB" ? <p className="text-muted-foreground text-xs">Storage isn&apos;t measured yet, so only a cap of 0 has an effect: it stops uploads.</p> : null}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={hardStop} onChange={(e) => setHardStop(e.target.checked)} /> Stop use at the cap
          </label>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`cap-until-${cap.meter}`}>Last day (empty: until changed)</Label>
            <Input id={`cap-until-${cap.meter}`} type="date" min={today} value={until} onChange={(e) => setUntil(e.target.value)} />
          </div>
        </div>
      }
      loadPreview={async () => {
        if ("error" in read) return { error: read.error };
        if (until && until < today) return { error: "Pick a last day from today on." };
        const before = words(cap.limitQuantity, cap.hardStop, cap.until ? cap.until.slice(0, 10) : "");
        const after = words(read.value, hardStop, read.value === null ? "" : until);
        if (before === after) return { error: "Nothing has changed yet." };
        return {
          changes: [{ label: meterLabel(cap.meter), before, after }],
          undoable: true,
          undoHint: "Set it back here. After the last day, the workspace's own cap applies again.",
          warnings: read.value !== null && hardStop ? ["People in this workspace are blocked once the cap is reached."] : [],
        };
      }}
      run={async (reason) =>
        "error" in read
          ? { error: read.error }
          : actionOutcome(
              await adminSetUsageCap({ workspaceId: workspace.id, meter: cap.meter, limitQuantity: read.value, hardStop, until: until && read.value !== null ? `${until}T23:59:59+02:00` : null, reason }),
              "Cap saved.",
            )
      }
    />
  );
}
