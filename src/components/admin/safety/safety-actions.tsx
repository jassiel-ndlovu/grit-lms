"use client";

/**
 * Trust and safety dialogs (contracts/admin.md 8.9, 8.10a): block and
 * unblock an address, write, change and take down an announcement, and
 * read a whole flagged study chat. Each shows what changes, takes a reason
 * and says whether it can be undone. None is destructive in the typed-
 * confirmation sense: a block lifts, an announcement can be taken down,
 * and a chat read only adds to the audit log.
 */

import * as React from "react";
import { Ban, BookOpenText, Megaphone, Pencil, ShieldCheck, Archive } from "lucide-react";

import { StatusChip } from "@/components/shell/status-chip";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { previewReach, readStudyChat, type StudyChatRead } from "@/app/dashboard/admin/safety/read-actions";
import { adminArchiveAnnouncement, adminBlockIp, adminCreateAnnouncement, adminUnblockIp, adminUpdateAnnouncement } from "@/features/admin/console/safety-actions";
import { announcementProblem } from "@/features/notifications/announcements/core";

import { ActionDialog } from "../action-dialog";
import { actionOutcome } from "../action-result";
import type { ActionPreview } from "../dialog-rules";
import { FILTER_SELECT } from "../filter-bar";
import {
  ANNOUNCEMENT_KIND,
  PERSONAS,
  TIERS,
  audienceWords,
  badIds,
  cidrProblem,
  concernOf,
  isoToSast,
  readIds,
  sastToIso,
  sastWords,
  type AnnouncementKindKey,
  type Targets,
} from "./safety-labels";

const small = (icon: React.ReactNode, text: string, variant: "outline" | "default" = "outline") => (
  <Button type="button" size="sm" variant={variant}>
    {icon} {text}
  </Button>
);
type Persona = (typeof PERSONAS)[number]["value"];
type Tier = (typeof TIERS)[number]["value"];
const preview = (p: Partial<ActionPreview> & Pick<ActionPreview, "changes" | "undoable">): ActionPreview => ({ warnings: [], ...p });
const today = () => new Date().toISOString().slice(0, 10);
const endOfDaySa = (d: string) => new Date(`${d}T23:59:59+02:00`).toISOString();

/* Blocked addresses -------------------------------------------------------- */

/** Block an address or a range. `ip` prefills it from a busy-address row. */
export function BlockIp({ ip, label = "Block an address" }: { ip?: string; label?: string }) {
  const [cidr, setCidr] = React.useState(ip ?? "");
  const [until, setUntil] = React.useState("");
  const [requestId] = React.useState(() => crypto.randomUUID());
  const problem = cidrProblem(cidr);
  return (
    <ActionDialog
      trigger={small(<Ban aria-hidden className="size-4" />, label, ip ? "outline" : "default")}
      title={ip ? `Block ${ip}` : "Block an address"}
      description="Sign-in and sign-up from it are refused with “Too many attempts. Try again later.” People already signed in carry on. It takes effect within a minute everywhere."
      submitLabel="Block"
      previewKey={`${cidr}|${until}`}
      fields={
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="block-cidr">Address or range</Label>
            <Input id="block-cidr" value={cidr} onChange={(e) => setCidr(e.target.value)} placeholder="203.0.113.7 or 203.0.113.0/24" autoComplete="off" />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="block-until">Lift by itself after (optional)</Label>
            <Input id="block-until" type="date" min={today()} value={until} onChange={(e) => setUntil(e.target.value)} className="w-auto" />
          </div>
        </div>
      }
      loadPreview={async () =>
        problem
          ? { error: problem }
          : preview({
              changes: [{ label: cidr.trim(), before: "allowed", after: until ? `blocked until the end of ${until}` : "blocked until lifted" }],
              undoable: true,
              undoHint: "Lift it from Blocked addresses.",
              warnings: cidr.includes("/") ? ["A range can cover a whole school or mobile network. Check it before you block it."] : [],
            })
      }
      run={async (reason) => actionOutcome(await adminBlockIp({ cidr: cidr.trim(), ...(until ? { until: endOfDaySa(until) } : {}), reason, requestId }), "Blocked.")}
    />
  );
}

export function UnblockIp({ block }: { block: { id: string; cidr: string } }) {
  return (
    <ActionDialog
      trigger={small(<ShieldCheck aria-hidden className="size-4" />, "Lift")}
      title={`Lift the block on ${block.cidr}`}
      description="Sign-in and sign-up from it work again within a minute."
      submitLabel="Lift block"
      loadPreview={async () => preview({ changes: [{ label: block.cidr, before: "blocked", after: "allowed" }], undoable: true, undoHint: "Block it again if you need to." })}
      run={async (reason) => actionOutcome(await adminUnblockIp({ id: block.id, reason }), (d) => (d.changed ? "Block lifted." : "It was already lifted."))}
    />
  );
}

/* Announcements ------------------------------------------------------------ */

export type AnnouncementDraftSource = {
  id: string;
  kind: AnnouncementKindKey;
  title: string;
  body: string;
  linkUrl: string | null;
  startsAt: string;
  endsAt: string;
  dismissible: boolean;
} & Targets;

type Draft = {
  kind: AnnouncementKindKey;
  title: string;
  body: string;
  linkUrl: string;
  startsAt: string;
  endsAt: string;
  dismissible: boolean;
  personas: string[];
  tierKeys: string[];
  workspaceIds: string;
  branchIds: string;
};

function draftOf(a: AnnouncementDraftSource | undefined, workspaceId: string | undefined): Draft {
  if (a) {
    return {
      kind: a.kind, title: a.title, body: a.body, linkUrl: a.linkUrl ?? "", startsAt: isoToSast(a.startsAt), endsAt: isoToSast(a.endsAt), dismissible: a.dismissible,
      personas: a.personas, tierKeys: a.tierKeys, workspaceIds: a.workspaceIds.join("\n"), branchIds: a.branchIds.join("\n"),
    };
  }
  const now = new Date();
  now.setMinutes(0, 0, 0);
  const start = new Date(now.getTime() + 3_600_000);
  return {
    kind: "INFO", title: "", body: "", linkUrl: "", startsAt: isoToSast(start), endsAt: isoToSast(new Date(start.getTime() + 7 * 86_400_000)), dismissible: true,
    personas: [], tierKeys: [], workspaceIds: workspaceId ?? "", branchIds: "",
  };
}

/** The checked values of a group of checkboxes. */
function toggle(list: string[], value: string, on: boolean): string[] {
  return on ? [...new Set([...list, value])] : list.filter((v) => v !== value);
}

function Checks({ legend, options, value, onChange, idPrefix }: { legend: string; options: readonly { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; idPrefix: string }) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {options.map((o) => (
          <label key={o.value} htmlFor={`${idPrefix}-${o.value}`} className="flex items-center gap-2 text-sm">
            <Checkbox id={`${idPrefix}-${o.value}`} checked={value.includes(o.value)} onCheckedChange={(c) => onChange(toggle(value, o.value, c === true))} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Write a new announcement, or change one (`announcement` given). Update
 * replaces every field, so the form starts from what is saved.
 */
export function AnnouncementEditor({ announcement, workspaceId }: { announcement?: AnnouncementDraftSource; workspaceId?: string }) {
  const editing = !!announcement;
  const [d, setD] = React.useState<Draft>(() => draftOf(announcement, workspaceId));
  const [requestId, setRequestId] = React.useState(() => crypto.randomUUID());
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const maintenance = d.kind === "MAINTENANCE";
  const startIso = sastToIso(d.startsAt);
  const endIso = sastToIso(d.endsAt);
  const wsIds = readIds(d.workspaceIds);
  const brIds = readIds(d.branchIds);
  const targets: Targets = { personas: d.personas, tierKeys: d.tierKeys, workspaceIds: wsIds, branchIds: brIds };
  const link = d.linkUrl.trim();
  const before = announcement ? draftOf(announcement, undefined) : null;

  function problem(): string | null {
    if (!d.title.trim()) return "Give it a title.";
    if (!d.body.trim()) return "Write what it says.";
    if (!startIso || !endIso) return "Give a start and an end.";
    const bad = badIds([...wsIds, ...brIds]);
    if (bad.length) return `These don't look like ids: ${bad.slice(0, 3).join(", ")}.`;
    if (wsIds.length > 200 || brIds.length > 200) return "At most 200 workspaces and 200 branches.";
    const p = announcementProblem({ startsAt: new Date(startIso), endsAt: new Date(endIso), linkUrl: link || null, personas: d.personas });
    return p ? `${p}.` : null;
  }

  async function load() {
    const p = problem();
    if (p) return { error: p };
    const reach = await previewReach(targets);
    const changes: ActionPreview["changes"] = [];
    const row = (label: string, was: string | null, now: string) => {
      if (!before || was !== now) changes.push({ label, before: before ? was : null, after: now });
    };
    row("Kind", before ? ANNOUNCEMENT_KIND[before.kind].label : null, ANNOUNCEMENT_KIND[d.kind].label);
    row("Title", before?.title ?? null, d.title.trim());
    row("Text", before?.body ?? null, d.body.trim().length > 80 ? `${d.body.trim().slice(0, 80)}…` : d.body.trim());
    row("Link", before ? before.linkUrl || "None" : null, link || "None");
    row("Shows", before ? `${sastWords(before.startsAt)} to ${sastWords(before.endsAt)}` : null, `${sastWords(d.startsAt)} to ${sastWords(d.endsAt)}`);
    row("Can be closed", before ? (before.dismissible && before.kind !== "MAINTENANCE" ? "Yes" : "No") : null, !maintenance && d.dismissible ? "Yes" : "No");
    const was = before ? audienceWords({ personas: before.personas, tierKeys: before.tierKeys, workspaceIds: readIds(before.workspaceIds), branchIds: readIds(before.branchIds) }) : null;
    row("For", was, audienceWords(targets));
    if (!changes.length) return { error: "Nothing has changed yet." };
    const warnings: string[] = [];
    if ("error" in reach) warnings.push(`We couldn't estimate who sees it: ${reach.error}`);
    else changes.push({ label: "Reaches today, roughly", before: null, after: `${reach.data.users.toLocaleString("en-ZA")} people in ${reach.data.workspaces.toLocaleString("en-ZA")} workspaces` });
    if (maintenance) warnings.push("Maintenance banners can't be closed. People see it on every page until it ends.");
    if (startIso && new Date(startIso) <= new Date()) warnings.push("It starts showing as soon as you save.");
    return preview({ changes, undoable: true, undoHint: editing ? "Change it again, or take it down." : "Take it down from the list at any time.", warnings });
  }

  const p = { kind: d.kind, title: d.title.trim(), body: d.body.trim(), linkUrl: link || null, startsAt: startIso ?? "", endsAt: endIso ?? "", dismissible: !maintenance && d.dismissible,
    personas: d.personas as Persona[], tierKeys: d.tierKeys as Tier[], workspaceIds: wsIds, branchIds: brIds };

  return (
    <ActionDialog
      trigger={editing ? small(<Pencil aria-hidden className="size-4" />, "Edit") : small(<Megaphone aria-hidden className="size-4" />, "New announcement", "default")}
      title={editing ? `Change “${announcement!.title}”` : "New announcement"}
      description="A banner at the top of every page for the people you choose. Plain text; times are South African."
      submitLabel={editing ? "Save changes" : "Publish"}
      previewKey={JSON.stringify(d)}
      fields={
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="ann-kind">Kind</Label>
            <select id="ann-kind" className={FILTER_SELECT} value={d.kind} onChange={(e) => set("kind", e.target.value as AnnouncementKindKey)}>
              {(Object.keys(ANNOUNCEMENT_KIND) as AnnouncementKindKey[]).map((k) => (
                <option key={k} value={k}>{ANNOUNCEMENT_KIND[k].label}</option>
              ))}
            </select>
            <p className="text-muted-foreground text-xs">{ANNOUNCEMENT_KIND[d.kind].hint}</p>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ann-title">Title</Label>
            <Input id="ann-title" maxLength={120} value={d.title} onChange={(e) => set("title", e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ann-body">What it says</Label>
            <Textarea id="ann-body" maxLength={1000} rows={3} value={d.body} onChange={(e) => set("body", e.target.value)} />
            <p className="text-muted-foreground text-xs">{d.body.length} of 1000 characters.</p>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ann-link">Link (optional)</Label>
            <Input id="ann-link" maxLength={300} value={d.linkUrl} onChange={(e) => set("linkUrl", e.target.value)} placeholder="https://… or /dashboard/help" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="ann-start">Starts</Label>
              <Input id="ann-start" type="datetime-local" value={d.startsAt} onChange={(e) => set("startsAt", e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="ann-end">Ends</Label>
              <Input id="ann-end" type="datetime-local" value={d.endsAt} onChange={(e) => set("endsAt", e.target.value)} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={!maintenance && d.dismissible} disabled={maintenance} onCheckedChange={(v) => set("dismissible", v)} /> People can close it
          </label>
          <Checks legend="Who sees it (none ticked: everyone)" idPrefix="ann-persona" options={PERSONAS} value={d.personas} onChange={(v) => set("personas", v)} />
          <Checks legend="Only workspaces on (none ticked: any plan)" idPrefix="ann-tier" options={TIERS} value={d.tierKeys} onChange={(v) => set("tierKeys", v)} />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="ann-ws">Only these workspaces (ids, optional)</Label>
              <Textarea id="ann-ws" rows={2} value={d.workspaceIds} onChange={(e) => set("workspaceIds", e.target.value)} className="font-mono text-xs" />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="ann-br">Only these branches (ids, optional)</Label>
              <Textarea id="ann-br" rows={2} value={d.branchIds} onChange={(e) => set("branchIds", e.target.value)} className="font-mono text-xs" />
            </div>
          </div>
          <p className="text-muted-foreground text-xs">Copy an id from a workspace&apos;s page. The choices combine: a person must match every box that has something in it.</p>
        </div>
      }
      loadPreview={load}
      run={async (reason) => {
        const r = editing
          ? actionOutcome(await adminUpdateAnnouncement({ id: announcement!.id, ...p, reason, requestId }), "Saved.")
          : actionOutcome(await adminCreateAnnouncement({ ...p, reason, requestId }), "Published.");
        if ("ok" in r) setRequestId(crypto.randomUUID());
        return r;
      }}
    />
  );
}

export function ArchiveAnnouncement({ announcement }: { announcement: { id: string; title: string; live: boolean } }) {
  return (
    <ActionDialog
      trigger={small(<Archive aria-hidden className="size-4" />, "Take down")}
      title={`Take down “${announcement.title}”`}
      description="It stops showing at once and stays in this list as taken down. A taken-down announcement can't be changed."
      submitLabel="Take down"
      loadPreview={async () =>
        preview({
          changes: [{ label: announcement.title, before: announcement.live ? "showing" : "not showing yet", after: "taken down" }],
          undoable: false,
          undoHint: "To show it again, write a new announcement.",
        })
      }
      run={async (reason) => actionOutcome(await adminArchiveAnnouncement({ id: announcement.id, reason }), (d) => (d.changed ? "Taken down." : "It was already taken down."))}
    />
  );
}

/* Flagged study chats ------------------------------------------------------ */

const timeWords = (iso: string) =>
  new Intl.DateTimeFormat("en-ZA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Johannesburg" }).format(new Date(iso));

/**
 * Read a whole flagged chat. A student's study chat is private, so the
 * read takes a reason and A records it in the audit log before the chat
 * is shown. The chat lives only in this dialog; nothing is cached.
 */
export function ReadStudyChat({ chat }: { chat: { chatId: string; student: string; course: string } }) {
  const [read, setRead] = React.useState<StudyChatRead | null>(null);
  return (
    <>
      <ActionDialog
        trigger={small(<BookOpenText aria-hidden className="size-4" />, "Read chat")}
        title={`Read ${chat.student}'s chat`}
        description={`The whole study chat in ${chat.course}. These are a student's private messages: read only what you need to act on the concern.`}
        submitLabel="Read the chat"
        loadPreview={async () =>
          preview({
            changes: [{ label: "Audit log", before: null, after: "Your read of this chat, with your reason" }],
            undoable: false,
            undoHint: "A read can't be taken back; it stays in the audit log.",
          })
        }
        run={async (reason) => {
          const r = await readStudyChat({ chatId: chat.chatId, reason });
          if ("error" in r) return { error: r.error };
          setRead(r.data);
          return { ok: "Opened. Your read is in the audit log.", auditId: r.data.auditId };
        }}
      />
      <Dialog open={!!read} onOpenChange={(o) => (o ? null : setRead(null))}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          {read ? (
            <>
              <DialogHeader>
                <DialogTitle>{read.chat.title || "Study chat"}</DialogTitle>
                <DialogDescription>
                  {read.chat.student.name} in {read.chat.course.name}, {read.chat.workspace.name}. Started {timeWords(read.chat.createdAt)}
                  {read.chat.flaggedAt ? `, flagged ${timeWords(read.chat.flaggedAt)}` : ""}.
                </DialogDescription>
              </DialogHeader>
              <ol className="flex flex-col gap-3" aria-label="Messages">
                {read.chat.messages.map((m) => {
                  const student = m.role === "USER";
                  const flagged = m.concern && m.concern !== "none";
                  return (
                    <li key={m.id} className={student ? "border-border rounded-md border p-3" : "bg-muted rounded-md p-3"}>
                      <p className="text-muted-foreground mb-1 flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-foreground font-medium">{student ? read.chat.student.name : "Study assistant"}</span>
                        <span>{timeWords(m.at)}</span>
                        {flagged ? <StatusChip tone={concernOf(m.concern).tone}>{concernOf(m.concern).label}</StatusChip> : null}
                        {m.outOfScope ? <StatusChip>Off topic</StatusChip> : null}
                      </p>
                      <p className="text-sm whitespace-pre-wrap">{m.content}</p>
                    </li>
                  );
                })}
              </ol>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
