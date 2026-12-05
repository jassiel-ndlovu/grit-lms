"use client";

/**
 * Admin team dialogs (contracts/admin.md 8.1): decide or withdraw a
 * two-person request, change a staff role, change the refund threshold.
 * Approving runs the stored action, so it shows the stored preview and asks
 * for the same typed confirmation the requester gave.
 */

import * as React from "react";
import { Check, Gauge, UserCog, Undo2, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminCancelApproval, adminDecideApproval, adminSetAdminSettings, adminSetStaffRole } from "@/features/admin/console/staff-actions";

import { ActionDialog } from "../action-dialog";
import { actionOutcome } from "../action-result";
import { STAFF_ROLE_CAN, STAFF_ROLE_LABEL, STAFF_ROLES, type StaffRole } from "../admin-perms";
import { randToCents } from "../money/money-labels";
import { approvalActionLabel, toActionPreview } from "./team-labels";

type StoredPreview = Parameters<typeof toActionPreview>[0];

const small = (icon: React.ReactNode, text: string, variant: "outline" | "default" = "outline") => (
  <Button type="button" size="sm" variant={variant}>
    {icon} {text}
  </Button>
);

export function ApproveRequest({ req }: { req: { id: string; action: string; requestedBy: string; reason: string; preview: StoredPreview } }) {
  const preview = toActionPreview(req.preview);
  return (
    <ActionDialog
      trigger={small(<Check aria-hidden className="size-4" />, "Approve", "default")}
      title={`Approve: ${approvalActionLabel(req.action)}`}
      description={`${req.requestedBy} asked for this: “${req.reason}”. Approving runs it now, as shown. If the target changed since they asked, nothing runs and they ask again.`}
      submitLabel="Approve and run"
      destructive
      loadPreview={async () => preview}
      run={async (note) =>
        actionOutcome(await adminDecideApproval({ id: req.id, approve: true, note }), (d) => (d.status === "EXECUTED" ? "Approved. It ran." : "Approved."))
      }
    />
  );
}

export function RejectRequest({ req }: { req: { id: string; action: string; requestedBy: string } }) {
  return (
    <ActionDialog
      trigger={small(<X aria-hidden className="size-4" />, "Reject")}
      title={`Reject: ${approvalActionLabel(req.action)}`}
      description={`Nothing runs. ${req.requestedBy} sees your reason and can ask again.`}
      submitLabel="Reject request"
      loadPreview={async () => ({ changes: [{ label: "Request", before: "waiting", after: "rejected" }], undoable: false, undoHint: "A rejected request stays rejected; they ask again if it's still needed.", warnings: [] })}
      run={async (note) => actionOutcome(await adminDecideApproval({ id: req.id, approve: false, note }), "Rejected. Nothing ran.")}
    />
  );
}

export function WithdrawRequest({ req }: { req: { id: string; action: string } }) {
  return (
    <ActionDialog
      trigger={small(<Undo2 aria-hidden className="size-4" />, "Withdraw")}
      title={`Withdraw: ${approvalActionLabel(req.action)}`}
      description="Your request leaves the other admins' inbox. Nothing runs."
      submitLabel="Withdraw request"
      loadPreview={async () => ({ changes: [{ label: "Request", before: "waiting", after: "withdrawn" }], undoable: false, undoHint: "Ask again from the same screen if it's still needed.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminCancelApproval({ id: req.id, reason }), "Withdrawn.")}
    />
  );
}

export function SetStaffRole({ person }: { person: { id: string; name: string; email: string; role: StaffRole } }) {
  const [role, setRole] = React.useState<StaffRole>(person.role);
  return (
    <ActionDialog
      trigger={small(<UserCog aria-hidden className="size-4" />, "Change role")}
      title={`Change ${person.name}'s staff role`}
      description="The role decides which parts of the admin console they can use. It applies from their next page load."
      submitLabel="Change role"
      destructive
      previewKey={role}
      fields={
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Role</legend>
          {STAFF_ROLES.map((r) => (
            <label key={r} className="border-border has-[:checked]:border-primary flex cursor-pointer gap-2 rounded-md border p-2 text-sm">
              <input type="radio" name="staff-role" value={r} checked={role === r} onChange={() => setRole(r)} className="mt-0.5" />
              <span>
                <span className="font-medium">{STAFF_ROLE_LABEL[r]}</span>
                <span className="text-muted-foreground block text-xs">{STAFF_ROLE_CAN[r]}</span>
              </span>
            </label>
          ))}
        </fieldset>
      }
      loadPreview={async () =>
        role === person.role
          ? { error: "Pick a different role." }
          : {
              changes: [{ label: "Staff role", before: STAFF_ROLE_LABEL[person.role], after: STAFF_ROLE_LABEL[role] }],
              undoable: true,
              undoHint: "Change it back here.",
              confirmText: person.email,
              warnings: person.role === "SUPER_ADMIN" ? ["They lose deleting accounts now, ownership moves and changing other admins."] : [],
            }
      }
      run={async (reason, confirm) => actionOutcome(await adminSetStaffRole({ userId: person.id, role, reason, confirm }), `${person.name} is now ${STAFF_ROLE_LABEL[role]}.`)}
    />
  );
}

export function RefundThreshold({ cents }: { cents: number }) {
  const [value, setValue] = React.useState((cents / 100).toFixed(2));
  const next = randToCents(value);
  const rand = (c: number) => `R${(c / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <ActionDialog
      trigger={small(<Gauge aria-hidden className="size-4" />, "Change threshold")}
      title="Change the refund approval threshold"
      description="Refunds above this amount wait for a second admin. Refunds at or below it run straight away."
      submitLabel="Save threshold"
      previewKey={value}
      fields={
        <div className="flex flex-col gap-1">
          <Label htmlFor="refund-threshold">Threshold in rand</Label>
          <Input id="refund-threshold" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
        </div>
      }
      loadPreview={async () =>
        next === null
          ? { error: "Enter an amount in rand, like 5000 or 5000.00." }
          : {
              changes: [{ label: "Refunds needing a second admin", before: `above ${rand(cents)}`, after: `above ${rand(next)}` }],
              undoable: true,
              undoHint: "Change it back here.",
              warnings: next === 0 ? ["Every refund will need a second admin."] : [],
            }
      }
      run={async (reason) => actionOutcome(await adminSetAdminSettings({ refundApprovalCents: next ?? cents, reason }), "Threshold saved.")}
    />
  );
}
