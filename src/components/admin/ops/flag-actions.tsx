"use client";

/**
 * Feature flag dialogs (contracts/admin.md 8.11a): the kill switch, the
 * rollout share and note, and one workspace's override. No typed
 * confirmation, so switching a feature off stays quick; each still takes a
 * reason.
 */

import * as React from "react";
import { Percent, Power, PowerOff, SlidersHorizontal } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { adminSetAiAlertSettings, adminSetFlag, adminSetWorkspaceFlag } from "@/features/admin/console/usage-actions";

import { ActionDialog } from "../action-dialog";
import { zarRate } from "./ai-labels";
import { actionOutcome } from "../action-result";
import { flagState, rolloutToBps } from "./flag-labels";

type Flag = { key: string; killed: boolean; rolloutBps: number; note: string | null; exists: boolean };

export function KillSwitch({ flag }: { flag: Flag }) {
  const off = flag.killed;
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant={off ? "outline" : "destructive"}>
          {off ? <Power aria-hidden className="size-4" /> : <PowerOff aria-hidden className="size-4" />} {off ? "Switch back on" : "Switch off"}
        </Button>
      }
      title={off ? `Switch ${flag.key} back on` : `Switch ${flag.key} off everywhere`}
      description={off ? "It follows its rollout and workspace overrides again." : "Every workspace loses it at once, whatever its rollout or overrides say. Use it when the feature is causing harm."}
      submitLabel={off ? "Switch on" : "Switch off"}
      destructive={!off}
      loadPreview={async () => ({
        changes: [{ label: flag.key, before: flagState(flag).label, after: flagState({ ...flag, killed: !off, exists: true }).label }],
        undoable: true,
        undoHint: off ? "Switch it off again here." : "Switch it back on here; overrides are kept.",
        warnings: [],
      })}
      run={async (reason) => actionOutcome(await adminSetFlag({ key: flag.key, killed: !off, reason }), off ? `${flag.key} is back on.` : `${flag.key} is off everywhere.`)}
    />
  );
}

export function EditRollout({ flag }: { flag: Flag }) {
  const [share, setShare] = React.useState(String(flag.rolloutBps / 100));
  const [note, setNote] = React.useState(flag.note ?? "");
  const bps = rolloutToBps(share);
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant="outline">
          <Percent aria-hidden className="size-4" /> Rollout
        </Button>
      }
      title={`Roll out ${flag.key}`}
      description="The share of workspaces that get it. Each workspace keeps its place, so raising the share only adds workspaces. Overrides win over the rollout."
      submitLabel="Save rollout"
      previewKey={`${share}:${note}`}
      fields={
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`ro-${flag.key}`}>Share of workspaces, %</Label>
            <Input id={`ro-${flag.key}`} inputMode="decimal" value={share} onChange={(e) => setShare(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`note-${flag.key}`}>Note for other admins (optional)</Label>
            <Textarea id={`note-${flag.key}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
      }
      loadPreview={async () => {
        if (bps === null) return { error: "Enter a share from 0 to 100." };
        const changes = [];
        if (bps !== flag.rolloutBps) changes.push({ label: "Rollout", before: `${flag.rolloutBps / 100}%`, after: `${bps / 100}%` });
        if (note.trim() !== (flag.note ?? "")) changes.push({ label: "Note", before: flag.note, after: note.trim() || null });
        if (!changes.length) return { error: "Nothing has changed yet." };
        return { changes, undoable: true, undoHint: "Change it back here.", warnings: bps < flag.rolloutBps ? ["Workspaces past the new share lose the feature now."] : [] };
      }}
      run={async (reason) => (bps === null ? { error: "Enter a share from 0 to 100." } : actionOutcome(await adminSetFlag({ key: flag.key, rolloutBps: bps, note: note.trim() || null, reason }), "Rollout saved."))}
    />
  );
}

export function WorkspaceFlagOverride({ flagKey, workspace, current }: { flagKey: string; workspace: { id: string; name: string }; current: { on: boolean; overridden: boolean } }) {
  const [choice, setChoice] = React.useState<"on" | "off" | "clear">(current.overridden ? (current.on ? "on" : "off") : "clear");
  const enabled = choice === "clear" ? null : choice === "on";
  const label = (c: "on" | "off" | "clear") => (c === "on" ? "Always on here" : c === "off" ? "Always off here" : "Follow the rollout");
  const was: "on" | "off" | "clear" = current.overridden ? (current.on ? "on" : "off") : "clear";
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant="outline">
          <SlidersHorizontal aria-hidden className="size-4" /> Override
        </Button>
      }
      title={`${flagKey} for ${workspace.name}`}
      description="An override beats the rollout for this workspace. Switching the flag off everywhere still wins."
      submitLabel="Save"
      previewKey={choice}
      fields={
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">For this workspace</legend>
          {(["on", "off", "clear"] as const).map((c) => (
            <label key={c} className="flex items-center gap-2 text-sm">
              <input type="radio" name={`ov-${workspace.id}`} checked={choice === c} onChange={() => setChoice(c)} /> {label(c)}
            </label>
          ))}
        </fieldset>
      }
      loadPreview={async () => (choice === was ? { error: "Nothing has changed yet." } : { changes: [{ label: workspace.name, before: label(was), after: label(choice) }], undoable: true, undoHint: "Change it back here.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminSetWorkspaceFlag({ key: flagKey, workspaceId: workspace.id, enabled, reason }), "Saved.")}
    />
  );
}

export function EditAiAlertSettings({ settings }: { settings: { usdZarRate: number; dailyPlatformAlertUsd: number | null } }) {
  const [rate, setRate] = React.useState(String(settings.usdZarRate));
  const [alert, setAlert] = React.useState(settings.dailyPlatformAlertUsd === null ? "" : String(settings.dailyPlatformAlertUsd));
  const r = Number(rate.replace(",", "."));
  const a = alert.trim() ? Number(alert) : null;
  const problem = !Number.isFinite(r) || r < 1 || r > 100 ? "Enter a rate from 1 to 100 rand per dollar." : a !== null && (!Number.isInteger(a) || a < 1 || a > 1_000_000) ? "Enter the alert as whole dollars from 1, or leave it empty for none." : null;
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant="outline">
          <SlidersHorizontal aria-hidden className="size-4" /> Change
        </Button>
      }
      title="AI cost settings"
      description="The rate converts AI cost to rand on these screens and for AI spend caps; credit prices don't change. The alert raises an error report once a day when today's AI cost passes it."
      submitLabel="Save settings"
      previewKey={`${rate}:${alert}`}
      fields={
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="ai-rate">Rand per US dollar</Label>
            <Input id="ai-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ai-alert">Daily alert, US dollars (empty: none)</Label>
            <Input id="ai-alert" inputMode="numeric" value={alert} onChange={(e) => setAlert(e.target.value)} />
          </div>
        </div>
      }
      loadPreview={async () => {
        if (problem) return { error: problem };
        const changes = [];
        if (r !== settings.usdZarRate) changes.push({ label: "Rate", before: zarRate(settings.usdZarRate), after: zarRate(r) });
        if (a !== settings.dailyPlatformAlertUsd) changes.push({ label: "Daily alert", before: settings.dailyPlatformAlertUsd === null ? "none" : `$${settings.dailyPlatformAlertUsd}`, after: a === null ? "none" : `$${a}` });
        if (!changes.length) return { error: "Nothing has changed yet." };
        return { changes, undoable: true, undoHint: "Change them back here.", warnings: r !== settings.usdZarRate ? ["AI spend caps count against the new rate from now on."] : [] };
      }}
      run={async (reason) => (problem ? { error: problem } : actionOutcome(await adminSetAiAlertSettings({ usdZarRate: r, dailyPlatformAlertUsd: a, reason }), "Settings saved."))}
    />
  );
}
