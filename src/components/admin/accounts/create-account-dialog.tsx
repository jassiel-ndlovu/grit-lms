"use client";

/**
 * "New account" (contracts/admin.md 3.2, adminCreateAccount). Students,
 * tutors, organisation staff and owners join a workspace; parents stand
 * alone until linked; a Nexa admin needs the override permission and the
 * new email typed as confirmation. A sign-in code, when one is made, is
 * shown once afterwards.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { adminCreateAccount } from "@/features/admin/console/account-actions";

import { ActionDialog } from "../action-dialog";
import { actionOutcome } from "../action-result";
import { FILTER_SELECT } from "../filter-bar";
import { CopyId } from "../raw";
import { adminRoutes } from "../routes";
import { KIND_LABEL, type AccountKind } from "./account-labels";

const NEEDS_WORKSPACE: AccountKind[] = ["student", "tutor", "staff", "owner"];

export function CreateAccountDialog({ canOverride, workspaceId: fixedWorkspace }: { canOverride: boolean; workspaceId?: string }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [kind, setKind] = React.useState<AccountKind>("student");
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [username, setUsername] = React.useState("");
  const [workspaceId, setWorkspaceId] = React.useState(fixedWorkspace ?? "");
  const [isMinor, setIsMinor] = React.useState(true);
  const [sendInvite, setSendInvite] = React.useState(true);
  const [requestId, setRequestId] = React.useState(() => crypto.randomUUID());
  const [made, setMade] = React.useState<{ userId: string | null; signInCode: string | null; inviteSent: boolean } | null>(null);
  const id = React.useId();

  const needsWs = NEEDS_WORKSPACE.includes(kind);
  const staffKind = kind === "tutor" || kind === "staff" || kind === "owner";
  const kinds = (Object.keys(KIND_LABEL) as AccountKind[]).filter((k) => k !== "admin" || canOverride);
  const problem =
    name.trim().length < 2
      ? "Enter the person's name."
      : needsWs && !workspaceId.trim()
        ? "Paste the workspace id they join (from the workspace page)."
        : !email.trim() && !(kind === "student" && username.trim())
          ? kind === "student"
            ? "Enter an email, or a username for a student without one."
            : "Enter an email."
          : null;

  return (
    <>
      <Button type="button" size="sm" onClick={() => { setRequestId(crypto.randomUUID()); setOpen(true); }}>
        <Plus aria-hidden className="size-4" /> New account
      </Button>
      <ActionDialog
        open={open}
        onOpenChange={setOpen}
        title="New account"
        description="Makes an account and, for students and staff, adds it to a workspace."
        submitLabel={`Create ${KIND_LABEL[kind].toLowerCase()}`}
        destructive={kind === "admin"}
        previewKey={[kind, name, email, username, workspaceId, isMinor, sendInvite].join("|")}
        fields={
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Kind</span>
              <select className={FILTER_SELECT} value={kind} onChange={(e) => setKind(e.target.value as AccountKind)}>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABEL[k]}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-name`}>Name</Label>
              <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-email`}>Email{kind === "student" ? " (optional)" : ""}</Label>
              <Input id={`${id}-email`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            {kind === "student" ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-user`}>Username (no email)</Label>
                <Input id={`${id}-user`} value={username} onChange={(e) => setUsername(e.target.value)} disabled={Boolean(email.trim())} />
              </div>
            ) : null}
            {needsWs && !fixedWorkspace ? (
              <div className="flex flex-col gap-1 sm:col-span-2">
                <Label htmlFor={`${id}-ws`}>Workspace id</Label>
                <Input id={`${id}-ws`} value={workspaceId} onChange={(e) => setWorkspaceId(e.target.value.trim())} className="font-mono" placeholder="from the workspace page or Ctrl+K" />
              </div>
            ) : null}
            {kind === "student" ? (
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={isMinor} onCheckedChange={setIsMinor} /> Under 18 (a parent pays and sees marks)
              </label>
            ) : null}
            {staffKind && email.trim() ? (
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={sendInvite} onCheckedChange={setSendInvite} /> Email an invite instead of a sign-in code
              </label>
            ) : null}
          </div>
        }
        loadPreview={async () => {
          if (problem) return { error: problem };
          const changes = [
            { label: "Account", before: null, after: `${name.trim()} · ${email.trim() || `@${username.trim()}`}` },
            { label: "Is", before: null, after: KIND_LABEL[kind] },
          ];
          if (needsWs) changes.push({ label: "Workspace", before: null, after: workspaceId.trim() });
          if (kind === "admin") changes.push({ label: "Platform role", before: null, after: "NEXA_ADMIN: full access to this console" });
          return {
            changes,
            undoable: true,
            undoHint: "Delete the account from its page if it was made by mistake.",
            confirmText: kind === "admin" ? email.trim() : undefined,
            warnings: [
              ...(staffKind && email.trim() && sendInvite ? ["An invite email goes to this address now."] : []),
              ...(!email.trim() || (staffKind && !sendInvite) ? ["A one-time sign-in code is shown once after this. Copy it before you close it."] : []),
            ],
          };
        }}
        run={async (reason, confirm) => {
          const r = await adminCreateAccount({
            kind,
            name: name.trim(),
            email: email.trim() || undefined,
            username: email.trim() ? undefined : username.trim() || undefined,
            workspaceId: needsWs ? workspaceId.trim() : undefined,
            membershipRole: kind === "tutor" ? "TUTOR" : kind === "staff" ? "ADMIN" : kind === "owner" ? "OWNER" : undefined,
            isMinor: kind === "student" ? isMinor : undefined,
            sendInvite: staffKind ? Boolean(email.trim()) && sendInvite : undefined,
            reason,
            requestId,
            ...(kind === "admin" ? { confirm } : {}),
          });
          const out = actionOutcome(r, (d) => (d.inviteSent ? "Account made. The invite is on its way." : "Account made."));
          if ("error" in out) return out;
          // An invite makes no account until it's accepted (userId null): the toast says enough.
          if (out.data.userId || out.data.signInCode) setMade(out.data);
          return out;
        }}
      />
      <Dialog open={made !== null} onOpenChange={(o) => (o ? null : setMade(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Account made</DialogTitle>
            <DialogDescription>
              {made?.signInCode ? "Give them this sign-in code. It is shown only now; they choose their own password when they first sign in." : made?.inviteSent ? "They'll get an email to set up their sign-in." : "They can sign in with their email."}
            </DialogDescription>
          </DialogHeader>
          {made?.signInCode ? <p className="bg-muted rounded-md p-3 text-center font-mono text-lg tracking-widest">{made.signInCode}</p> : null}
          {made?.userId ? <CopyId id={made.userId} label="user id" /> : null}
          <DialogFooter>
            {made?.signInCode ? (
              <Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(made.signInCode ?? "")}>
                Copy code
              </Button>
            ) : null}
            <Button
              type="button"
              disabled={!made?.userId}
              onClick={() => {
                const userId = made?.userId;
                setMade(null);
                if (userId) router.push(adminRoutes.account(userId));
              }}
            >
              Open the account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
