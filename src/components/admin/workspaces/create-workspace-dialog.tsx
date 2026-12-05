"use client";

/**
 * "New workspace" (contracts/admin.md 3.2, adminCreateWorkspace): a solo
 * tutor's or an organisation, owned by an existing account (by user id) or
 * a new one (name and email). A new owner's sign-in code shows once.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { adminCreateWorkspace } from "@/features/admin/console/account-actions";

import { ActionDialog } from "../action-dialog";
import { actionOutcome } from "../action-result";
import { SignInCodeDialog } from "../accounts/sign-in-code-dialog";
import { FILTER_SELECT } from "../filter-bar";
import { adminRoutes } from "../routes";

export function CreateWorkspaceDialog() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [kind, setKind] = React.useState<"ORGANISATION" | "SOLO">("ORGANISATION");
  const [name, setName] = React.useState("");
  const [existing, setExisting] = React.useState(true);
  const [ownerId, setOwnerId] = React.useState("");
  const [ownerName, setOwnerName] = React.useState("");
  const [ownerEmail, setOwnerEmail] = React.useState("");
  const [trial, setTrial] = React.useState(true);
  const [requestId, setRequestId] = React.useState(() => crypto.randomUUID());
  const [code, setCode] = React.useState<string | null>(null);
  const [goTo, setGoTo] = React.useState<string | null>(null);

  const problem =
    name.trim().length < 2
      ? "Enter the workspace's name."
      : existing
        ? !/^[A-Za-z0-9_-]{10,64}$/.test(ownerId)
          ? "Paste the owner's user id, or switch to a new owner."
          : null
        : ownerName.trim().length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)
          ? "Enter the new owner's name and email."
          : null;

  return (
    <>
      <Button type="button" size="sm" onClick={() => { setRequestId(crypto.randomUUID()); setOpen(true); }}>
        <Plus aria-hidden className="size-4" /> New workspace
      </Button>
      <ActionDialog
        open={open}
        onOpenChange={setOpen}
        title="New workspace"
        description="Sets up a solo tutor's or an organisation's workspace with its owner."
        submitLabel="Create workspace"
        previewKey={[kind, name, existing, ownerId, ownerName, ownerEmail, trial].join("|")}
        fields={
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Kind</span>
              <select className={FILTER_SELECT} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="ORGANISATION">Organisation</option>
                <option value="SOLO">Solo tutor</option>
              </select>
            </label>
            <div className="flex flex-col gap-1">
              <Label htmlFor="ws-name">Name</Label>
              <Input id="ws-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
            </div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <Switch checked={existing} onCheckedChange={setExisting} /> The owner already has an account
            </label>
            {existing ? (
              <div className="flex flex-col gap-1 sm:col-span-2">
                <Label htmlFor="ws-owner">Owner&apos;s user id</Label>
                <Input id="ws-owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value.trim())} className="font-mono" />
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ws-oname">Owner&apos;s name</Label>
                  <Input id="ws-oname" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ws-oemail">Owner&apos;s email</Label>
                  <Input id="ws-oemail" type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value.trim())} />
                </div>
              </>
            )}
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <Switch checked={trial} onCheckedChange={setTrial} /> Start the free trial
            </label>
          </div>
        }
        loadPreview={async () => {
          if (problem) return { error: problem };
          return {
            changes: [
              { label: "Workspace", before: null, after: `${name.trim()} (${kind === "SOLO" ? "solo tutor" : "organisation"})` },
              { label: "Owner", before: null, after: existing ? ownerId : `${ownerName.trim()} · ${ownerEmail} (new account)` },
              { label: "Billing", before: null, after: trial ? "Trial starts today" : "No trial" },
            ],
            undoable: true,
            undoHint: "Close the workspace if it was made by mistake.",
            warnings: existing ? [] : ["A new owner account is made, with a one-time sign-in code shown once after this."],
          };
        }}
        run={async (reason) => {
          const r = await adminCreateWorkspace({
            kind,
            name: name.trim(),
            ...(existing ? { ownerUserId: ownerId } : { owner: { name: ownerName.trim(), email: ownerEmail } }),
            startTrial: trial,
            reason,
            requestId,
          });
          const out = actionOutcome(r, (d) => `${name.trim()} made (${d.slug}).`);
          if ("error" in out) return out;
          // A returns the new owner's code beside the typed result (admin.md 1.1).
          const code = (out.data as { signInCode?: string | null }).signInCode;
          if (code) {
            setCode(code);
            setGoTo(adminRoutes.workspace(out.data.workspaceId));
          } else router.push(adminRoutes.workspace(out.data.workspaceId));
          return out;
        }}
      />
      <SignInCodeDialog
        code={code}
        onClose={() => {
          setCode(null);
          if (goTo) router.push(goTo);
        }}
      />
    </>
  );
}
