"use client";

/**
 * Actions on one row of the account page: a membership (role, status,
 * ownership), a learner row (move to another workspace), a parent link
 * (unlink) and a session (sign out). contracts/admin.md 3.4 and 3.5.
 */

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  adminMoveLearner,
  adminRevokeSessions,
  adminSetMembership,
  adminTransferOwnership,
  adminUnlinkGuardian,
} from "@/features/admin/console/account-actions";

import { ActionDialog } from "../action-dialog";
import { actionOutcome } from "../action-result";
import { FILTER_SELECT } from "../filter-bar";
import { MEMBERSHIP_ROLES, MEMBERSHIP_ROLE_LABEL, type MembershipRole } from "./account-labels";

const small = { type: "button" as const, size: "sm" as const, variant: "outline" as const, className: "h-7" };

export function MembershipActions({
  m,
  person,
  canChange,
  canTransfer,
}: {
  m: { id: string; role: MembershipRole; status: "ACTIVE" | "SUSPENDED"; workspace: { id: string; name: string; confirmToken: string } };
  person: { id: string; name: string };
  /** admin.accounts */
  canChange: boolean;
  /** admin.merge (Super admin); may still need a second admin's approval. */
  canTransfer: boolean;
}) {
  const [role, setRole] = React.useState<MembershipRole>(m.role);
  const [status, setStatus] = React.useState(m.status);
  const [demote, setDemote] = React.useState<"ADMIN" | "TUTOR">("ADMIN");
  return (
    <div className="flex flex-wrap justify-end gap-1">
      <ActionDialog
        trigger={<Button {...small} disabled={!canChange}>Change</Button>}
        title={`${person.name} in ${m.workspace.name}`}
        description="Changes their role or pauses them in this workspace only. Nexa refuses a change that leaves the workspace with no active owner."
        submitLabel="Save"
        previewKey={`${role}|${status}`}
        fields={
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Role</span>
              <select className={FILTER_SELECT} value={role} onChange={(e) => setRole(e.target.value as MembershipRole)}>
                {MEMBERSHIP_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {MEMBERSHIP_ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Status</span>
              <select className={FILTER_SELECT} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="ACTIVE">Active</option>
                <option value="SUSPENDED">Paused in this workspace</option>
              </select>
            </label>
          </div>
        }
        loadPreview={async () => ({
          changes: [
            ...(role !== m.role ? [{ label: "Role", before: MEMBERSHIP_ROLE_LABEL[m.role], after: MEMBERSHIP_ROLE_LABEL[role] }] : []),
            ...(status !== m.status ? [{ label: "Status", before: m.status.toLowerCase(), after: status.toLowerCase() }] : []),
          ],
          undoable: true,
          warnings: role === "OWNER" && m.role !== "OWNER" ? ["To hand over ownership and demote the current owner, use Transfer ownership instead."] : [],
        })}
        run={async (reason) =>
          actionOutcome(
            await adminSetMembership({ membershipId: m.id, ...(role !== m.role ? { role } : {}), ...(status !== m.status ? { status } : {}), reason }),
            "Membership updated.",
          )
        }
      />
      {m.role !== "OWNER" ? (
        <ActionDialog
          trigger={<Button {...small} disabled={!canTransfer}>Make owner</Button>}
          destructive
          title={`Make ${person.name} the owner of ${m.workspace.name}`}
          description="They become the owner; every current owner steps down to the role you pick. The subscription's billing email moves to them."
          submitLabel="Transfer ownership"
          previewKey={demote}
          fields={
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Current owners become</span>
              <select className={FILTER_SELECT} value={demote} onChange={(e) => setDemote(e.target.value as typeof demote)}>
                <option value="ADMIN">Admin</option>
                <option value="TUTOR">Tutor</option>
              </select>
            </label>
          }
          loadPreview={async () => ({
            changes: [
              { label: `${person.name}`, before: MEMBERSHIP_ROLE_LABEL[m.role], after: "Owner" },
              { label: "Current owners", before: "Owner", after: MEMBERSHIP_ROLE_LABEL[demote] },
              { label: "Billing email", before: "current owner's", after: `${person.name}'s` },
            ],
            undoable: true,
            undoHint: "Transfer it back the same way.",
            confirmText: m.workspace.confirmToken,
            warnings: ["Moving ownership needs a second admin. Nothing changes until another admin approves it on Approvals."],
          })}
          run={async (reason, confirm) =>
            actionOutcome(await adminTransferOwnership({ workspaceId: m.workspace.id, toUserId: person.id, demoteFormerTo: demote, reason, confirm }), `${person.name} owns ${m.workspace.name} now.`)
          }
        />
      ) : null}
    </div>
  );
}

export function MoveLearner({ learnerId, from, person, canMove }: { learnerId: string; from: string; person: { name: string; confirmToken: string }; canMove: boolean }) {
  const [to, setTo] = React.useState("");
  return (
    <ActionDialog
      trigger={<Button {...small} disabled={!canMove}>Move</Button>}
      destructive
      title={`Move ${person.name} to another workspace`}
      description="Moves the student. Their classes in the old workspace end; their marks and work stay with those classes. Enrol them again in the new workspace's courses."
      submitLabel="Move student"
      previewKey={to}
      fields={
        <div className="flex flex-col gap-1">
          <Label htmlFor="move-to">New workspace id</Label>
          <Input id="move-to" value={to} onChange={(e) => setTo(e.target.value.trim())} className="font-mono" />
        </div>
      }
      loadPreview={async () => {
        if (!/^[A-Za-z0-9_-]{10,64}$/.test(to)) return { error: "Paste the workspace id to move them to." };
        return {
          changes: [
            { label: "Workspace", before: from, after: to },
            { label: "Enrolments", before: "open", after: "closed" },
          ],
          undoable: false,
          undoHint: "Moving back doesn't reopen the enrolments: they must be made again.",
          confirmText: person.confirmToken,
          warnings: [],
        };
      }}
      run={async (reason, confirm) =>
        actionOutcome(await adminMoveLearner({ learnerId, toWorkspaceId: to, reason, confirm }), "Moved. Enrol them in the new workspace's courses.")
      }
    />
  );
}

export function UnlinkGuardian({ guardianshipId, label }: { guardianshipId: string; label: string }) {
  return (
    <ActionDialog
      trigger={<Button {...small}>Unlink</Button>}
      title="Remove this parent link"
      description="The parent stops seeing this child's marks, fees and messages."
      submitLabel="Unlink"
      loadPreview={async () => ({ changes: [{ label: "Parent link", before: label, after: null }], undoable: true, undoHint: "Link them again from Actions.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminUnlinkGuardian({ guardianshipId, reason }), "Unlinked.")}
    />
  );
}

export function RevokeSession({ userId, sessionId, label }: { userId: string; sessionId: string; label: string }) {
  return (
    <ActionDialog
      trigger={<Button {...small}>Sign out</Button>}
      title="End this session"
      description="Signs them out on that device only."
      submitLabel="End session"
      loadPreview={async () => ({ changes: [{ label: "Session", before: label, after: "ended" }], undoable: false, undoHint: "Harmless: they can sign in again.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminRevokeSessions({ userId, sessionId, reason }), "Session ended.")}
    />
  );
}
