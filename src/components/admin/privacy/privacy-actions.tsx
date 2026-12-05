"use client";

/**
 * Privacy and support dialogs (contracts/admin.md 8.12 to 8.15). Data
 * requests, retention rules, legal holds, the support queue's assignment,
 * notes and saved replies, and the real account merge.
 *
 * Typed confirmation where A asks for it: running a data request (the
 * person's confirm token), a retention rule (its data type), releasing a
 * hold (the account's token or the workspace's slug) and a merge (the
 * merged account's token).
 */

import * as React from "react";
import { Archive, CheckCheck, Download, FileLock2, GitMerge, MessageSquarePlus, Pencil, Play, Plus, ShieldOff, UserCheck, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { adminMergeAccounts } from "@/features/admin/console/account-actions";
import {
  adminAddSupportNote,
  adminArchiveCannedReply,
  adminAssignDataRequest,
  adminAssignSupportQuery,
  adminCreateDataRequest,
  adminPlaceLegalHold,
  adminRefuseDataRequest,
  adminReleaseLegalHold,
  adminRunDataRequest,
  adminSaveCannedReply,
  adminSetRetentionRule,
  adminVerifyDataRequest,
} from "@/features/admin/console/privacy-actions";
import { retentionProblem } from "@/features/admin/console/privacy-core";

import { ActionDialog } from "../action-dialog";
import { actionOutcome, splitServerError } from "../action-result";
import type { ActionPreview } from "../dialog-rules";
import { FILTER_SELECT } from "../filter-bar";
import { toActionPreview } from "../team/team-labels";
import { DR_KIND, TOPIC_SHORT, SUPPORT_TOPICS, keepWords, type SupportTopicKey } from "./privacy-labels";

type Staff = { id: string; name: string };
type Who = { id: string; name: string; email: string };

const small = (icon: React.ReactNode, text: string, variant: "outline" | "default" = "outline") => (
  <Button type="button" size="sm" variant={variant}>
    {icon} {text}
  </Button>
);
const preview = (p: Partial<ActionPreview> & Pick<ActionPreview, "changes" | "undoable">): ActionPreview => ({ warnings: [], ...p });

function StaffSelect({ id, value, onChange, staff, noneLabel }: { id: string; value: string; onChange: (v: string) => void; staff: Staff[]; noneLabel: string }) {
  return (
    <select id={id} className={FILTER_SELECT} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{noneLabel}</option>
      {staff.map((s) => (
        <option key={s.id} value={s.id}>{s.name}</option>
      ))}
    </select>
  );
}

/* Data requests ------------------------------------------------------------ */

/** Log a request that came in by email or a support query. `person` fixes who it's for (the account page). */
export function CreateDataRequest({ person }: { person?: Who }) {
  const [kind, setKind] = React.useState<"EXPORT" | "DELETION">("EXPORT");
  const [via, setVia] = React.useState<"EMAIL" | "SUPPORT">("EMAIL");
  const [userId, setUserId] = React.useState(person?.id ?? "");
  const [queryId, setQueryId] = React.useState("");
  const [requestId, setRequestId] = React.useState(() => crypto.randomUUID());
  const uid = userId.trim();
  const qid = queryId.trim();
  return (
    <ActionDialog
      trigger={small(<Plus aria-hidden className="size-4" />, "Log a request", person ? "outline" : "default")}
      title={person ? `Log a data request for ${person.name}` : "Log a data request"}
      description="For a request that came by email or a support query. The law gives 30 days from today. You check who asked before anything runs."
      submitLabel="Log request"
      previewKey={`${kind}|${via}|${uid}|${qid}`}
      fields={
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="dr-kind">They asked for</Label>
              <select id="dr-kind" className={FILTER_SELECT} value={kind} onChange={(e) => setKind(e.target.value as "EXPORT" | "DELETION")}>
                <option value="EXPORT">{DR_KIND.EXPORT}</option>
                <option value="DELETION">{DR_KIND.DELETION}</option>
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="dr-via">It came by</Label>
              <select id="dr-via" className={FILTER_SELECT} value={via} onChange={(e) => setVia(e.target.value as "EMAIL" | "SUPPORT")}>
                <option value="EMAIL">Email</option>
                <option value="SUPPORT">Support query</option>
              </select>
            </div>
          </div>
          {person ? null : (
            <div className="flex flex-col gap-1">
              <Label htmlFor="dr-user">User id of the person</Label>
              <Input id="dr-user" value={userId} onChange={(e) => setUserId(e.target.value)} className="font-mono text-xs" autoComplete="off" />
            </div>
          )}
          {via === "SUPPORT" ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor="dr-query">Support query id (optional)</Label>
              <Input id="dr-query" value={queryId} onChange={(e) => setQueryId(e.target.value)} className="font-mono text-xs" autoComplete="off" />
            </div>
          ) : null}
        </div>
      }
      loadPreview={async () =>
        !/^[A-Za-z0-9_-]{1,64}$/.test(uid)
          ? { error: "Paste the person's user id, from their account page." }
          : qid && !/^[A-Za-z0-9_-]{1,64}$/.test(qid)
            ? { error: "That support query id doesn't look right." }
            : preview({
                changes: [
                  { label: "Request", before: null, after: `${DR_KIND[kind]}, by ${via === "EMAIL" ? "email" : "support query"}` },
                  { label: "For", before: null, after: person ? `${person.name} (${person.email})` : uid },
                  { label: "Due", before: null, after: "30 days from today" },
                ],
                undoable: true,
                undoHint: "Refuse it if it was logged by mistake.",
              })
      }
      run={async (reason) => {
        const r = actionOutcome(await adminCreateDataRequest({ kind, userId: uid, via, ...(via === "SUPPORT" && qid ? { supportQueryId: qid } : {}), reason, requestId }), (d) => `Logged. Due ${d.dueAt.slice(0, 10)}.`);
        if ("ok" in r) setRequestId(crypto.randomUUID());
        return r;
      }}
    />
  );
}

export function VerifyDataRequest({ request }: { request: { id: string; who: string } }) {
  const [how, setHow] = React.useState("");
  return (
    <ActionDialog
      trigger={small(<UserCheck aria-hidden className="size-4" />, "Verify")}
      title={`Confirm it's really ${request.who}`}
      description="Say how you checked the person asking is the account holder: for example, they wrote from the account's email, or answered from a signed-in support query."
      submitLabel="Mark verified"
      previewKey={how}
      fields={
        <div className="flex flex-col gap-1">
          <Label htmlFor="dr-how">How you checked</Label>
          <Input id="dr-how" maxLength={500} value={how} onChange={(e) => setHow(e.target.value)} />
        </div>
      }
      loadPreview={async () =>
        how.trim().length < 3
          ? { error: "Say how you checked who they are." }
          : preview({ changes: [{ label: "Status", before: "Received", after: "In progress, verified" }, { label: "How", before: null, after: how.trim() }], undoable: false, undoHint: "If it was wrong, refuse the request." })
      }
      run={async (reason) => actionOutcome(await adminVerifyDataRequest({ id: request.id, how: how.trim(), reason }), (d) => (d.changed ? "Verified." : "It was already verified."))}
    />
  );
}

export function AssignDataRequest({ request, staff }: { request: { id: string; assignedToId: string | null }; staff: Staff[] }) {
  const [to, setTo] = React.useState(request.assignedToId ?? "");
  const name = (id: string | null) => (id ? staff.find((s) => s.id === id)?.name ?? "someone" : "Nobody");
  return (
    <ActionDialog
      trigger={small(<UserCheck aria-hidden className="size-4" />, "Assign")}
      title="Assign this request"
      description="Who sees it through to the end."
      submitLabel="Assign"
      previewKey={to}
      fields={
        <div className="flex flex-col gap-1">
          <Label htmlFor="dr-assign">Assign to</Label>
          <StaffSelect id="dr-assign" value={to} onChange={setTo} staff={staff} noneLabel="Nobody" />
        </div>
      }
      loadPreview={async () =>
        (to || null) === request.assignedToId ? { error: "Choose someone else." } : preview({ changes: [{ label: "Assigned to", before: name(request.assignedToId), after: name(to || null) }], undoable: true, undoHint: "Assign it again." })
      }
      run={async (reason) => actionOutcome(await adminAssignDataRequest({ id: request.id, toUserId: to || null, reason }), "Assigned.")}
    />
  );
}

/**
 * Run a verified request. An export gives a download link: the download
 * marks it done, and support sends the file on. A deletion schedules the
 * usual 14-day deletion, which emails the person a link to cancel.
 */
export function RunDataRequest({ request }: { request: { id: string; kind: "EXPORT" | "DELETION"; who: string; confirmToken: string; onLegalHold: boolean } }) {
  const [download, setDownload] = React.useState<string | null>(null);
  const exporting = request.kind === "EXPORT";
  return (
    <>
      <ActionDialog
        trigger={small(<Play aria-hidden className="size-4" />, exporting ? "Prepare export" : "Schedule deletion", "default")}
        destructive={!exporting}
        title={exporting ? `Prepare ${request.who}'s data` : `Delete ${request.who}'s account`}
        description={
          exporting
            ? "Builds a copy of everything Nexa holds about them, as one file. You download it next; that download marks the request done. Send it to them through their support query, never by plain email."
            : "Schedules the usual 14-day deletion. They get an email with a link to cancel. Invoices and payments stay under “Former user” for tax law."
        }
        submitLabel={exporting ? "Prepare export" : "Schedule deletion"}
        loadPreview={async () =>
          request.onLegalHold && !exporting
            ? { error: "This account is under a legal hold, so it can't be deleted. Release the hold first, or refuse the request." }
            : preview({
                changes: exporting
                  ? [{ label: "Export", before: null, after: "ready to download" }]
                  : [
                      { label: "Account", before: "active", after: "deleted in 14 days unless they cancel" },
                      { label: "Request", before: "In progress", after: "done once the account is anonymised" },
                    ],
                undoable: !exporting,
                undoHint: exporting ? "The file is built from what's there now; nothing changes in their account." : "Cancel the deletion from their account page within 14 days.",
                confirmText: request.confirmToken,
                warnings: request.onLegalHold && exporting ? ["This account is under a legal hold. An export is still allowed."] : [],
              })
        }
        run={async (reason, confirm) => {
          const r = actionOutcome(await adminRunDataRequest({ id: request.id, reason, confirm }), (d) => (d.downloadUrl ? "Ready. Download it now." : `Deletion scheduled.`));
          if ("ok" in r && r.data.downloadUrl) setDownload(r.data.downloadUrl);
          return r;
        }}
      />
      {download ? (
        <Button asChild size="sm">
          <a href={download} download onClick={() => setTimeout(() => setDownload(null), 1000)}>
            <Download aria-hidden className="size-4" /> Download export
          </a>
        </Button>
      ) : null}
    </>
  );
}

export function RefuseDataRequest({ request }: { request: { id: string; who: string } }) {
  const [why, setWhy] = React.useState("");
  return (
    <ActionDialog
      trigger={small(<X aria-hidden className="size-4" />, "Refuse")}
      title={`Refuse ${request.who}'s request`}
      description="When the law lets you, for example you couldn't confirm who asked. Tell them why yourself; this only records it."
      submitLabel="Refuse request"
      previewKey={why}
      fields={
        <div className="flex flex-col gap-1">
          <Label htmlFor="dr-why">Why it&apos;s refused (kept with the request)</Label>
          <Textarea id="dr-why" maxLength={1000} rows={3} value={why} onChange={(e) => setWhy(e.target.value)} />
        </div>
      }
      loadPreview={async () => (why.trim().length < 3 ? { error: "Say why it's refused." } : preview({ changes: [{ label: "Status", before: "open", after: "Refused" }], undoable: false, undoHint: "If they ask again, log a new request." }))}
      run={async (reason) => actionOutcome(await adminRefuseDataRequest({ id: request.id, refusedReason: why.trim(), reason }), (d) => (d.changed ? "Refused." : "It was already closed."))}
    />
  );
}

/* Retention ---------------------------------------------------------------- */

export function EditRetentionRule({ rule }: { rule: { dataType: string; label: string; keepDays: number; minimumDays: number; enabled: boolean; dueNow: number } }) {
  const [days, setDays] = React.useState(String(rule.keepDays));
  const [on, setOn] = React.useState(rule.enabled);
  const n = Number(days);
  const problem = retentionProblem(rule.dataType, n);
  const switchingOn = on && !rule.enabled;
  return (
    <ActionDialog
      trigger={small(<Pencil aria-hidden className="size-4" />, "Change")}
      destructive={on}
      title={`Keep ${rule.label.toLowerCase()}`}
      description="While a rule is on, the daily housekeeping job deletes rows older than the keep period, up to 20,000 a run. Rows of anyone under a legal hold are skipped. Invoices, payments, refunds and credit notes are never deleted by a rule."
      submitLabel="Save rule"
      previewKey={`${days}|${on}`}
      fields={
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="ret-days">Keep for (days)</Label>
            <Input id="ret-days" type="number" min={rule.minimumDays} value={days} onChange={(e) => setDays(e.target.value)} className="w-40" />
            <p className="text-muted-foreground text-xs">{Number.isFinite(n) && n > 0 ? keepWords(n) : "—"}. At least {keepWords(rule.minimumDays)}.</p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={on} onCheckedChange={setOn} /> Delete older rows
          </label>
        </div>
      }
      loadPreview={async () => {
        if (problem) return { error: `${problem}.` };
        if (n === rule.keepDays && on === rule.enabled) return { error: "Nothing has changed yet." };
        const changes: ActionPreview["changes"] = [];
        if (n !== rule.keepDays) changes.push({ label: "Keep for", before: keepWords(rule.keepDays), after: keepWords(n) });
        if (on !== rule.enabled) changes.push({ label: "Deleting", before: rule.enabled ? "on" : "off", after: on ? "on" : "off" });
        return preview({
          changes,
          undoable: !on,
          undoHint: on ? "Deleted rows can't be brought back. Switching the rule off stops further deletes." : "Nothing is deleted while it's off.",
          confirmText: rule.dataType,
          warnings: switchingOn
            ? [`About ${rule.dueNow.toLocaleString("en-ZA")} rows are older than ${keepWords(rule.keepDays)} today and would go at the next run${n !== rule.keepDays ? " (the count is for the old period)" : ""}.`, "Switching a rule on needs the owner's OK."]
            : [],
        });
      }}
      run={async (reason, confirm) =>
        actionOutcome(await adminSetRetentionRule({ dataType: rule.dataType, ...(n !== rule.keepDays ? { keepDays: n } : {}), ...(on !== rule.enabled ? { enabled: on } : {}), reason, confirm }), "Rule saved.")
      }
    />
  );
}

/* Legal holds -------------------------------------------------------------- */

/** On an account or workspace page: `target` says which. */
export function PlaceLegalHold({ target }: { target: { userId?: string; workspaceId?: string; name: string } }) {
  const isUser = !!target.userId;
  return (
    <ActionDialog
      trigger={small(<FileLock2 aria-hidden className="size-4" />, "Place legal hold")}
      title={`Place a legal hold on ${target.name}`}
      description={
        <>
          {isUser
            ? "For a dispute, an investigation or a court order. While it's on, the account can't be deleted or merged, data requests can't delete it, and retention rules skip its rows."
            : "For a dispute, an investigation or a court order. While it's on, retention rules skip the workspace's rows."}{" "}
          The reason is shown on the hold: give the matter&apos;s reference and who asked.
        </>
      }
      submitLabel="Place hold"
      loadPreview={async () => preview({ changes: [{ label: "Legal hold", before: "none", after: "on" }], undoable: true, undoHint: "Release it from Legal holds when the matter closes." })}
      run={async (reason) => actionOutcome(await adminPlaceLegalHold({ ...(isUser ? { userId: target.userId } : { workspaceId: target.workspaceId }), reason }), "Hold placed.")}
    />
  );
}

export function ReleaseLegalHold({ hold }: { hold: { id: string; on: string; confirmToken: string } }) {
  return (
    <ActionDialog
      trigger={small(<ShieldOff aria-hidden className="size-4" />, "Release")}
      destructive
      title={`Release the hold on ${hold.on}`}
      description="Deletion, merging and retention apply to it again. A deletion that was due while the hold was on goes ahead at the next run."
      submitLabel="Release hold"
      loadPreview={async () => preview({ changes: [{ label: "Legal hold", before: "on", after: "released" }], undoable: true, undoHint: "Place a new hold; anything deleted in between stays deleted.", confirmText: hold.confirmToken })}
      run={async (reason, confirm) => actionOutcome(await adminReleaseLegalHold({ id: hold.id, reason, confirm }), (d) => (d.changed ? "Released." : "It was already released."))}
    />
  );
}

/* Support ------------------------------------------------------------------ */

export function AssignSupportQuery({ query, staff }: { query: { id: string; number: number; assignedToId: string | null }; staff: Staff[] }) {
  const [to, setTo] = React.useState(query.assignedToId ?? "");
  const name = (id: string | null) => (id ? staff.find((s) => s.id === id)?.name ?? "someone" : "Nobody");
  return (
    <ActionDialog
      trigger={small(<UserCheck aria-hidden className="size-4" />, "Assign")}
      title={`Assign query #${query.number}`}
      description="Who answers it. They see it in the queue under their name."
      submitLabel="Assign"
      previewKey={to}
      fields={
        <div className="flex flex-col gap-1">
          <Label htmlFor={`sq-assign-${query.id}`}>Assign to</Label>
          <StaffSelect id={`sq-assign-${query.id}`} value={to} onChange={setTo} staff={staff} noneLabel="Nobody" />
        </div>
      }
      loadPreview={async () =>
        (to || null) === query.assignedToId ? { error: "Choose someone else." } : preview({ changes: [{ label: "Assigned to", before: name(query.assignedToId), after: name(to || null) }], undoable: true, undoHint: "Assign it again." })
      }
      run={async (reason) => actionOutcome(await adminAssignSupportQuery({ id: query.id, toUserId: to || null, reason }), "Assigned.")}
    />
  );
}

/**
 * An internal note on any query, Nexa's or a workspace's. Only staff see
 * it. The note is its own reason, so this is a small form, not a dialog.
 */
export function AddSupportNote({ query, replies }: { query: { id: string; number: number }; replies: { id: string; title: string; body: string }[] }) {
  const [open, setOpen] = React.useState(false);
  const [body, setBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const id = `note-${query.id}`;

  async function save() {
    setBusy(true);
    setMsg(null);
    const r = await adminAddSupportNote({ id: query.id, body: body.trim() });
    setBusy(false);
    if (r?.data) {
      setBody("");
      setMsg({ ok: true, text: "Note added. Only staff see it." });
    } else {
      setMsg({ ok: false, text: r?.serverError ? splitServerError(r.serverError).message : "The note wasn't saved. Try again." });
    }
  }

  if (!open) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        <MessageSquarePlus aria-hidden className="size-4" /> Note
      </Button>
    );
  }
  return (
    <div className="flex w-72 flex-col gap-2">
      <Label htmlFor={id}>Internal note on #{query.number}</Label>
      {replies.length ? (
        <select className={FILTER_SELECT} aria-label="Start from a saved reply" defaultValue="" onChange={(e) => setBody((b) => `${b}${b ? "\n\n" : ""}${replies.find((x) => x.id === e.target.value)?.body ?? ""}`)}>
          <option value="">Start from a saved reply…</option>
          {replies.map((x) => (
            <option key={x.id} value={x.id}>{x.title}</option>
          ))}
        </select>
      ) : null}
      <Textarea id={id} rows={4} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
      <div className="flex gap-2">
        <Button type="button" size="sm" disabled={busy || !body.trim()} onClick={save}>
          <CheckCheck aria-hidden className="size-4" /> Add note
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => { setOpen(false); setMsg(null); }}>
          Close
        </Button>
      </div>
      {msg ? <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-muted-foreground text-xs" : "text-destructive text-xs"}>{msg.text}</p> : null}
    </div>
  );
}

export function SaveCannedReply({ reply }: { reply?: { id: string; title: string; body: string; topic: SupportTopicKey | null } }) {
  const [title, setTitle] = React.useState(reply?.title ?? "");
  const [body, setBody] = React.useState(reply?.body ?? "");
  const [topic, setTopic] = React.useState<string>(reply?.topic ?? "");
  const editing = !!reply;
  return (
    <ActionDialog
      trigger={editing ? small(<Pencil aria-hidden className="size-4" />, "Edit") : small(<Plus aria-hidden className="size-4" />, "New saved reply", "default")}
      title={editing ? `Change “${reply!.title}”` : "New saved reply"}
      description="Text staff start an answer from. Plain text; no names of people."
      submitLabel="Save reply"
      previewKey={`${title}|${body}|${topic}`}
      fields={
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="cr-title">Title</Label>
            <Input id="cr-title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cr-topic">Topic (optional)</Label>
            <select id="cr-topic" className={FILTER_SELECT} value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="">Any topic</option>
              {SUPPORT_TOPICS.map((t) => (
                <option key={t} value={t}>{TOPIC_SHORT[t]}</option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="cr-body">Text</Label>
            <Textarea id="cr-body" maxLength={5000} rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
        </div>
      }
      loadPreview={async () => {
        if (!title.trim() || !body.trim()) return { error: "Give it a title and text." };
        const changes: ActionPreview["changes"] = [];
        if (!reply || reply.title !== title.trim()) changes.push({ label: "Title", before: reply?.title ?? null, after: title.trim() });
        if (!reply || (reply.topic ?? "") !== topic) changes.push({ label: "Topic", before: reply ? (reply.topic ? TOPIC_SHORT[reply.topic] : "Any") : null, after: topic ? TOPIC_SHORT[topic as SupportTopicKey] : "Any" });
        if (!reply || reply.body !== body.trim()) changes.push({ label: "Text", before: reply ? `${reply.body.slice(0, 60)}…` : null, after: body.trim().length > 60 ? `${body.trim().slice(0, 60)}…` : body.trim() });
        if (!changes.length) return { error: "Nothing has changed yet." };
        return preview({ changes, undoable: true, undoHint: "Edit or archive it." });
      }}
      run={async (reason) =>
        actionOutcome(await adminSaveCannedReply({ ...(reply ? { id: reply.id } : {}), title: title.trim(), body: body.trim(), topic: (topic || null) as SupportTopicKey | null, reason }), "Saved.")
      }
    />
  );
}

export function ArchiveCannedReply({ reply }: { reply: { id: string; title: string } }) {
  return (
    <ActionDialog
      trigger={small(<Archive aria-hidden className="size-4" />, "Archive")}
      title={`Archive “${reply.title}”`}
      description="It leaves the list staff pick from. Notes already written with it are unchanged."
      submitLabel="Archive"
      loadPreview={async () => preview({ changes: [{ label: reply.title, before: "in use", after: "archived" }], undoable: false, undoHint: "Write it again as a new saved reply." })}
      run={async (reason) => actionOutcome(await adminArchiveCannedReply({ id: reply.id, reason }), (d) => (d.changed ? "Archived." : "It was already archived."))}
    />
  );
}

/* Merge -------------------------------------------------------------------- */

/**
 * The real merge (contracts/admin.md 8.15). The preview comes from A's dry
 * run; running it asks a second admin. There is no unmerge.
 */
export function MergeAccounts({ keep, merge }: { keep: { id: string; name: string }; merge: { id: string; name: string; confirmToken: string } }) {
  return (
    <ActionDialog
      trigger={small(<GitMerge aria-hidden className="size-4" />, "Merge accounts…", "default")}
      destructive
      title={`Merge ${merge.name} into ${keep.name}`}
      description={`Everything that belongs to ${merge.name} moves onto ${keep.name}. ${merge.name}'s account is then closed: it can't sign in and is renamed “Merged account”. History of who did what stays as it was.`}
      submitLabel="Ask to merge"
      loadPreview={async () => {
        const r = await adminMergeAccounts({ keepUserId: keep.id, mergeUserId: merge.id, reason: "Preview only", confirm: merge.confirmToken, dryRun: true });
        if (!r) return { error: "We couldn't reach the server." };
        if (r.serverError) return { error: splitServerError(r.serverError).message };
        const d = r.data as { dryRun?: boolean; preview?: Parameters<typeof toActionPreview>[0] } | undefined;
        if (!d?.preview) return { error: "The server didn't describe the merge." };
        const p = toActionPreview(d.preview);
        // A lists every table it compares; the ones where nothing moves are noise.
        p.changes = p.changes.filter((c) => !(c.before === "0" && c.after === "0"));
        return { ...p, undoable: false, undoHint: "There is no unmerge.", confirmText: p.confirmText ?? merge.confirmToken };
      }}
      run={async (reason, confirm) => actionOutcome(await adminMergeAccounts({ keepUserId: keep.id, mergeUserId: merge.id, reason, confirm }), "Merged.")}
    />
  );
}
