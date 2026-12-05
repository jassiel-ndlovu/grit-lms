"use client";

/**
 * The account page's "Actions" menu (contracts/admin.md 3.3 to 3.6). Every
 * item opens an ActionDialog that lists what changes, takes a reason, asks
 * for the account's confirm token when A's contract calls the action
 * destructive, and says whether it can be undone.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Eye } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  adminCancelDeletion,
  adminChangeEmail,
  adminDeleteNow,
  adminForcePasswordReset,
  adminLinkGuardian,
  adminResetTwoFactor,
  adminRevokeSessions,
  adminScheduleDeletion,
  adminSetEmailVerified,
  adminSetLegacyRole,
  adminSetPlatformRole,
  adminSuspendUser,
  adminUnsuspendUser,
} from "@/features/admin/console/account-actions";
import { adminStartImpersonation } from "@/features/admin/console/impersonation-actions";
import { adminLockUser, adminUnlockUser } from "@/features/admin/console/safety-actions";

import { ActionDialog } from "../action-dialog";
import { actionOutcome, isPendingText } from "../action-result";
import type { ActionPreview } from "../dialog-rules";
import { FILTER_SELECT } from "../filter-bar";
import { adminRoutes } from "../routes";
import { SignInCodeDialog } from "./sign-in-code-dialog";
import { LEGACY_ROLES, STATUS_LABEL, type AccountStatus } from "./account-labels";
import type { AdminPerms } from "../admin-perms";

export interface AccountSummary {
  id: string;
  name: string;
  email: string;
  username: string | null;
  emailIsPlaceholder: boolean;
  confirmToken: string;
  status: AccountStatus;
  platformRole: "USER" | "NEXA_ADMIN";
  legacyRole: (typeof LEGACY_ROLES)[number];
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  sessions: number;
  deletionDueAt: string | null;
  suspendedUntil: string | null;
  /** When a sign-in lock ends; undefined while the account read doesn't say. */
  lockedUntil?: string | null;
  isSelf: boolean;
  soleOwnerOf: string[];
}

type Key =
  | "impersonate" | "suspend" | "unsuspend" | "reset" | "revoke" | "twofa" | "verify" | "unverify" | "email"
  | "platform" | "legacy" | "link" | "schedule" | "cancelDeletion" | "deleteNow" | "lock" | "unlock";

const preview = (p: Partial<ActionPreview> & Pick<ActionPreview, "changes" | "undoable">): ActionPreview => ({ warnings: [], ...p });
const today = () => new Date().toISOString().slice(0, 10);

export function AccountActions({ a, perms, deletionsOn }: { a: AccountSummary; perms: AdminPerms; deletionsOn: boolean }) {
  const [open, setOpen] = React.useState<Key | null>(null);
  const [code, setCode] = React.useState<string | null>(null);
  const deleted = a.status === "deleted";
  const suspended = a.status === "suspended";
  const scheduled = a.status === "deletion_scheduled";
  const adminTarget = a.platformRole === "NEXA_ADMIN";
  const locked = !!a.lockedUntil && new Date(a.lockedUntil) > new Date();
  // Each action needs its own permission (admin.md 8.2a); acting on another
  // Nexa admin also needs admin.override (Super admin).
  const may = (perm: boolean) => perm && !a.isSelf && (!adminTarget || perms.override);
  const canImpersonate = perms.impersonate;

  const items: { key: Key; label: string; show: boolean; enabled: boolean; danger?: boolean; group: string }[] = [
    { group: "Access", key: "impersonate", label: "View as this person…", show: true, enabled: canImpersonate && !a.isSelf && !adminTarget && !suspended && !deleted },
    { group: "Access", key: "suspend", label: "Suspend…", show: !suspended && !deleted, enabled: may(perms.accounts), danger: true },
    { group: "Access", key: "unsuspend", label: "Unsuspend…", show: suspended, enabled: may(perms.accounts) },
    { group: "Security", key: "lock", label: "Lock sign-in…", show: !deleted && !locked, enabled: may(perms.security), danger: true },
    { group: "Security", key: "unlock", label: "Unlock sign-in…", show: !deleted && a.lockedUntil !== null && (a.lockedUntil === undefined || locked), enabled: may(perms.security) },
    { group: "Security", key: "reset", label: "Force a password reset…", show: !deleted, enabled: may(perms.accounts) },
    { group: "Security", key: "revoke", label: `Sign out everywhere (${a.sessions})…`, show: !deleted, enabled: may(perms.accounts) && a.sessions > 0 },
    { group: "Security", key: "twofa", label: "Reset two-factor…", show: a.twoFactorEnabled && !deleted, enabled: may(perms.security), danger: true },
    { group: "Security", key: "verify", label: "Mark email verified…", show: !a.emailVerified && !a.emailIsPlaceholder && !deleted, enabled: may(perms.accounts) },
    { group: "Security", key: "unverify", label: "Mark email unverified…", show: a.emailVerified && !deleted, enabled: may(perms.accounts) },
    { group: "Security", key: "email", label: "Change email…", show: !deleted, enabled: may(perms.security), danger: true },
    { group: "Roles", key: "platform", label: adminTarget ? "Remove Nexa admin…" : "Make Nexa admin…", show: !deleted, enabled: !a.isSelf && perms.staff, danger: true },
    { group: "Roles", key: "legacy", label: "Change legacy role…", show: !deleted, enabled: may(perms.accounts) },
    { group: "Roles", key: "link", label: "Link a parent or child…", show: !deleted, enabled: may(perms.accounts) },
    { group: "Deletion", key: "schedule", label: "Schedule deletion…", show: !scheduled && !deleted, enabled: may(perms.accounts), danger: true },
    { group: "Deletion", key: "cancelDeletion", label: "Cancel deletion…", show: scheduled, enabled: may(perms.accounts) },
    { group: "Deletion", key: "deleteNow", label: "Delete now…", show: !deleted, enabled: may(perms.delete) && deletionsOn, danger: true },
  ];
  const groups = [...new Set(items.filter((i) => i.show).map((i) => i.group))];

  return (
    <div className="flex gap-2">
      {canImpersonate && !deleted ? (
        <Button type="button" size="sm" variant="outline" disabled={!items[0].enabled} onClick={() => setOpen("impersonate")}>
          <Eye aria-hidden className="size-4" /> View as
        </Button>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="sm">
            Actions <ChevronDown aria-hidden className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {groups.map((g, gi) => (
            <React.Fragment key={g}>
              {gi > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuLabel className="text-muted-foreground text-xs">{g}</DropdownMenuLabel>
              {items
                .filter((i) => i.show && i.group === g)
                .map((i) => (
                  <DropdownMenuItem key={i.key} disabled={!i.enabled} onSelect={() => setOpen(i.key)} className={i.danger ? "text-destructive focus:text-destructive" : undefined}>
                    {i.label}
                  </DropdownMenuItem>
                ))}
            </React.Fragment>
          ))}
          {a.isSelf ? <p className="text-muted-foreground px-2 py-1.5 text-xs">This is your own account: you can&apos;t suspend, delete, demote or view as yourself.</p> : null}
          {!deletionsOn && !deleted ? <p className="text-muted-foreground px-2 py-1.5 text-xs">Delete now is switched off on this deployment.</p> : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {open ? <AccountDialog k={open} a={a} close={() => setOpen(null)} onCode={setCode} /> : null}
      <SignInCodeDialog code={code} onClose={() => setCode(null)} />
    </div>
  );
}

function AccountDialog({ k, a, close, onCode }: { k: Key; a: AccountSummary; close: () => void; onCode: (code: string) => void }) {
  const router = useRouter();
  const common = { open: true, onOpenChange: (o: boolean) => (o ? null : close()) };
  const who = `${a.name} (${a.emailIsPlaceholder ? `@${a.username ?? a.id}` : a.email})`;
  const status = STATUS_LABEL[a.status];

  // Fields some dialogs need.
  const [minutes, setMinutes] = React.useState(30);
  const [until, setUntil] = React.useState("");
  const [sendEmail, setSendEmail] = React.useState(!a.emailIsPlaceholder);
  const [newEmail, setNewEmail] = React.useState("");
  const [markVerified, setMarkVerified] = React.useState(true);
  const [notifyOld, setNotifyOld] = React.useState(true);
  const [role, setRole] = React.useState<(typeof LEGACY_ROLES)[number]>(a.legacyRole);
  const [otherId, setOtherId] = React.useState("");
  const [direction, setDirection] = React.useState<"parentOf" | "childOf">("parentOf");
  const [relationship, setRelationship] = React.useState<"PARENT" | "GUARDIAN" | "OTHER">("PARENT");

  switch (k) {
    case "impersonate":
      return (
        <ActionDialog
          {...common}
          title={`View Nexa as ${a.name}`}
          description="You'll see exactly what they see. A red banner stays on every page with a Stop button. Payments, password, email and two-factor changes are blocked while you do."
          submitLabel="Start viewing"
          previewKey={String(minutes)}
          fields={
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">For how long</span>
              <select className={FILTER_SELECT} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {[5, 15, 30, 45, 60].map((m) => (
                  <option key={m} value={m}>
                    {m} minutes
                  </option>
                ))}
              </select>
            </label>
          }
          loadPreview={async () =>
            preview({
              changes: [
                { label: "You are signed in as", before: "yourself", after: who },
                { label: "Ends", before: null, after: `in ${minutes} minutes, or when you press Stop` },
              ],
              undoable: true,
              undoHint: "Press Stop on the banner at any time.",
              warnings: ["Everything you do is recorded under both your names."],
            })
          }
          run={async (reason) => actionOutcome(await adminStartImpersonation({ userId: a.id, minutes, reason }), `Now viewing as ${a.name}.`)}
          onDone={() => {
            // A full load, so the new session's cookie is used everywhere.
            window.location.assign("/dashboard");
          }}
        />
      );
    case "suspend":
      return (
        <ActionDialog
          {...common}
          destructive
          title={`Suspend ${a.name}`}
          description="They're signed out everywhere and can't sign in until unsuspended. Their work, memberships and payments stay as they are."
          submitLabel="Suspend account"
          previewKey={until}
          fields={
            <div className="flex flex-col gap-1">
              <Label htmlFor="suspend-until">Lift by itself on (optional)</Label>
              <Input id="suspend-until" type="date" min={today()} value={until} onChange={(e) => setUntil(e.target.value)} className="w-auto" />
            </div>
          }
          loadPreview={async () =>
            preview({
              changes: [
                { label: "Status", before: status, after: until ? `Suspended until ${until}` : "Suspended" },
                { label: "Sessions", before: `${a.sessions} signed in`, after: "all ended" },
              ],
              undoable: true,
              undoHint: "Unsuspend from this page.",
            })
          }
          run={async (reason) =>
            actionOutcome(await adminSuspendUser({ userId: a.id, until: until ? new Date(`${until}T00:00:00`).toISOString() : null, reason }), (d) => `Suspended. ${d.sessionsRevoked} sessions ended.`)
          }
        />
      );
    case "unsuspend":
      return (
        <ActionDialog
          {...common}
          title={`Unsuspend ${a.name}`}
          description="They can sign in again straight away."
          submitLabel="Unsuspend"
          loadPreview={async () => preview({ changes: [{ label: "Status", before: status, after: "Active" }], undoable: true, undoHint: "Suspend again." })}
          run={async (reason) => actionOutcome(await adminUnsuspendUser({ userId: a.id, reason }), "Unsuspended. They can sign in again.")}
        />
      );
    case "lock":
      return (
        <ActionDialog
          {...common}
          destructive
          title={`Lock ${a.name}'s sign-in`}
          description="For a break-in or a run of bad sign-ins. They're signed out everywhere and can't sign in by any method until the lock ends. Unlike suspending, it ends by itself and nothing else about the account changes."
          submitLabel="Lock sign-in"
          previewKey={until}
          fields={
            <div className="flex flex-col gap-1">
              <Label htmlFor="lock-until">Until the end of (optional; 24 hours if empty)</Label>
              <Input id="lock-until" type="date" min={today()} value={until} onChange={(e) => setUntil(e.target.value)} className="w-auto" />
            </div>
          }
          loadPreview={async () =>
            preview({
              changes: [
                { label: "Sign-in", before: "allowed", after: until ? `locked until the end of ${until}` : "locked for 24 hours" },
                { label: "Sessions", before: `${a.sessions} signed in`, after: "all ended" },
              ],
              undoable: true,
              undoHint: "Unlock from this page; their sessions don't come back, they sign in again.",
            })
          }
          run={async (reason) =>
            actionOutcome(await adminLockUser({ userId: a.id, ...(until ? { until: new Date(`${until}T23:59:59+02:00`).toISOString() } : {}), reason }), (d) => (d.changed ? "Locked. They're signed out everywhere." : "It was already locked until then."))
          }
        />
      );
    case "unlock":
      return (
        <ActionDialog
          {...common}
          title={`Unlock ${a.name}'s sign-in`}
          description="Clears a lock, whether an admin set it or too many failed sign-ins did. They can sign in straight away."
          submitLabel="Unlock"
          loadPreview={async () =>
            preview({
              changes: [{ label: "Sign-in", before: a.lockedUntil ? `locked until ${new Date(a.lockedUntil).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg" })}` : "locked, if it is", after: "allowed" }],
              undoable: true,
              undoHint: "Lock it again.",
            })
          }
          run={async (reason) => actionOutcome(await adminUnlockUser({ userId: a.id, reason }), (d) => (d.changed ? "Unlocked. They can sign in." : "It wasn't locked; nothing changed."))}
        />
      );
    case "reset":
      return (
        <ActionDialog
          {...common}
          destructive
          title="Force a password reset"
          description="Clears their password and signs them out everywhere. They choose a new one at their next sign-in."
          submitLabel="Reset password"
          previewKey={String(sendEmail)}
          fields={
            a.emailIsPlaceholder ? (
              <p className="text-muted-foreground text-sm">This account has no real email, so you get a one-time sign-in code to pass on.</p>
            ) : (
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={sendEmail} onCheckedChange={setSendEmail} /> Email them a reset link
              </label>
            )
          }
          loadPreview={async () =>
            preview({
              changes: [
                { label: "Password", before: "set", after: "cleared" },
                { label: "Sessions", before: `${a.sessions} signed in`, after: "all ended" },
                { label: "Next sign-in", before: null, after: sendEmail && !a.emailIsPlaceholder ? `reset link sent to ${a.email}` : "with a one-time sign-in code you'll see next" },
              ],
              undoable: false,
              undoHint: "The old password stops working at once.",
            })
          }
          run={async (reason) => {
            const out = actionOutcome(await adminForcePasswordReset({ userId: a.id, sendEmail: sendEmail && !a.emailIsPlaceholder, reason }), (d) =>
              d.emailed ? "Password cleared. The reset email is on its way." : "Password cleared.",
            );
            if (!("error" in out) && out.data.signInCode) onCode(out.data.signInCode);
            return out;
          }}
        />
      );
    case "revoke":
      return (
        <ActionDialog
          {...common}
          title="Sign out everywhere"
          description="Ends every session on every device. They can sign straight back in."
          submitLabel="Sign out everywhere"
          loadPreview={async () => preview({ changes: [{ label: "Sessions", before: `${a.sessions} signed in`, after: "0" }], undoable: false, undoHint: "Harmless: they just sign in again." })}
          run={async (reason) => actionOutcome(await adminRevokeSessions({ userId: a.id, reason }), (d) => `${d.revoked} sessions ended.`)}
        />
      );
    case "twofa":
      return (
        <ActionDialog
          {...common}
          destructive
          title="Reset two-factor"
          description="Removes their authenticator and backup codes, and signs them out. Use it when they've lost their phone, after checking who they are."
          submitLabel="Reset two-factor"
          loadPreview={async () =>
            preview({
              changes: [
                { label: "Two-factor", before: "On", after: "Off" },
                { label: "Sessions", before: `${a.sessions}`, after: "0" },
              ],
              undoable: false,
              undoHint: "They set it up again themselves; owners and Nexa admins are asked to at their next sign-in.",
              confirmText: a.confirmToken,
            })
          }
          run={async (reason, confirm) => actionOutcome(await adminResetTwoFactor({ userId: a.id, reason, confirm }), "Two-factor reset.")}
        />
      );
    case "verify":
    case "unverify": {
      const verified = k === "verify";
      return (
        <ActionDialog
          {...common}
          title={verified ? "Mark email verified" : "Mark email unverified"}
          description={verified ? "Use when they've shown you they own the address another way. Nexa then sends them notification emails." : "Nexa stops sending them notification emails until they verify again."}
          submitLabel={verified ? "Mark verified" : "Mark unverified"}
          loadPreview={async () => preview({ changes: [{ label: a.email, before: verified ? "not verified" : "verified", after: verified ? "verified" : "not verified" }], undoable: true })}
          run={async (reason) => actionOutcome(await adminSetEmailVerified({ userId: a.id, verified, reason }), verified ? "Email marked verified." : "Email marked unverified.")}
        />
      );
    }
    case "email":
      return (
        <ActionDialog
          {...common}
          destructive
          title="Change sign-in email"
          description="They sign in with the new address from now on and are signed out everywhere."
          submitLabel="Change email"
          previewKey={[newEmail, markVerified, notifyOld].join("|")}
          fields={
            <div className="space-y-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="new-email">New email</Label>
                <Input id="new-email" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value.trim())} />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={markVerified} onCheckedChange={setMarkVerified} /> Mark the new address verified
              </label>
              {!a.emailIsPlaceholder ? (
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={notifyOld} onCheckedChange={setNotifyOld} /> Tell the old address it changed
                </label>
              ) : null}
            </div>
          }
          loadPreview={async () => {
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) return { error: "Enter the new email address." };
            return preview({
              changes: [
                { label: "Email", before: a.emailIsPlaceholder ? "(none)" : a.email, after: newEmail },
                { label: "Verified", before: a.emailVerified ? "yes" : "no", after: markVerified ? "yes" : "no" },
                { label: "Sessions", before: `${a.sessions}`, after: "0" },
              ],
              undoable: true,
              undoHint: "Change it back the same way.",
              confirmText: a.confirmToken,
              warnings: notifyOld && !a.emailIsPlaceholder ? [`An email goes to ${a.email} saying their sign-in email changed.`] : [],
            });
          }}
          run={async (reason, confirm) =>
            actionOutcome(await adminChangeEmail({ userId: a.id, newEmail, markVerified, notifyOld: notifyOld && !a.emailIsPlaceholder, reason, confirm }), (d) => `Email changed to ${d.email}.`)
          }
        />
      );
    case "platform": {
      const make = a.platformRole !== "NEXA_ADMIN";
      return (
        <ActionDialog
          {...common}
          destructive
          title={make ? `Make ${a.name} a Nexa admin` : `Remove ${a.name} as a Nexa admin`}
          description={make ? "They get this whole console: every account, workspace and rand on Nexa." : "They lose the console. Their legacy role goes back to what their workspaces imply."}
          submitLabel={make ? "Make Nexa admin" : "Remove Nexa admin"}
          loadPreview={async () =>
            preview({
              changes: [
                { label: "Platform role", before: a.platformRole, after: make ? "NEXA_ADMIN" : "USER" },
                { label: "Legacy role", before: a.legacyRole, after: make ? "ADMIN" : "from their workspaces" },
              ],
              undoable: true,
              confirmText: a.confirmToken,
              warnings: make ? ["Nexa admins should have two-factor on before they use the console."] : [],
            })
          }
          run={async (reason, confirm) => actionOutcome(await adminSetPlatformRole({ userId: a.id, platformRole: make ? "NEXA_ADMIN" : "USER", reason, confirm }), make ? "They're a Nexa admin now." : "Nexa admin removed.")}
        />
      );
    }
    case "legacy":
      return (
        <ActionDialog
          {...common}
          title="Change legacy role"
          description="The old single role, still read by a few legacy pages. Workspace roles are changed on the Memberships tab."
          submitLabel="Change role"
          previewKey={role}
          fields={
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Legacy role</span>
              <select className={FILTER_SELECT} value={role} onChange={(e) => setRole(e.target.value as typeof role)}>
                {LEGACY_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
          }
          loadPreview={async () => preview({ changes: role === a.legacyRole ? [] : [{ label: "Legacy role", before: a.legacyRole, after: role }], undoable: true })}
          run={async (reason) => actionOutcome(await adminSetLegacyRole({ userId: a.id, role, reason }), "Legacy role changed.")}
        />
      );
    case "link":
      return (
        <ActionDialog
          {...common}
          title="Link a parent or child"
          description="Makes an active parent link, with consent recorded as given through Nexa support. The parent then sees the child's marks and fees."
          submitLabel="Link"
          previewKey={[otherId, direction, relationship].join("|")}
          fields={
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">{a.name} is the</span>
                <select className={FILTER_SELECT} value={direction} onChange={(e) => setDirection(e.target.value as typeof direction)}>
                  <option value="parentOf">parent of…</option>
                  <option value="childOf">child of…</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium">Relationship</span>
                <select className={FILTER_SELECT} value={relationship} onChange={(e) => setRelationship(e.target.value as typeof relationship)}>
                  <option value="PARENT">Parent</option>
                  <option value="GUARDIAN">Guardian</option>
                  <option value="OTHER">Other</option>
                </select>
              </label>
              <div className="flex flex-col gap-1 sm:col-span-2">
                <Label htmlFor="other-id">The other account&apos;s user id</Label>
                <Input id="other-id" value={otherId} onChange={(e) => setOtherId(e.target.value.trim())} className="font-mono" placeholder="from their account page or Ctrl+K" />
              </div>
            </div>
          }
          loadPreview={async () => {
            if (!/^[A-Za-z0-9_-]{10,64}$/.test(otherId)) return { error: "Paste the other account's user id." };
            if (otherId === a.id) return { error: "That's this account. Paste the other person's id." };
            const parent = direction === "parentOf" ? a.name : otherId;
            const child = direction === "parentOf" ? otherId : a.name;
            return preview({ changes: [{ label: "Parent link", before: null, after: `${parent} → ${child} (${relationship.toLowerCase()})` }], undoable: true, undoHint: "Unlink it from the Family links tab." });
          }}
          run={async (reason) =>
            actionOutcome(
              await adminLinkGuardian({
                guardianUserId: direction === "parentOf" ? a.id : otherId,
                studentUserId: direction === "parentOf" ? otherId : a.id,
                relationship,
                reason,
              }),
              "Linked.",
            )
          }
        />
      );
    case "schedule":
      return (
        <ActionDialog
          {...common}
          destructive
          title={`Schedule deletion of ${a.name}`}
          description="They're signed out and can't sign in. After 14 days the account is anonymised. They get an email with a link to cancel."
          submitLabel="Schedule deletion"
          loadPreview={async () =>
            preview({
              changes: [
                { label: "Status", before: status, after: "Deletion scheduled (14 days)" },
                { label: "Sessions", before: `${a.sessions}`, after: "0" },
              ],
              undoable: true,
              undoHint: "Cancel the deletion any time in the 14 days.",
              confirmText: a.confirmToken,
              warnings: [
                ...(a.soleOwnerOf.length ? [`They're the only owner of ${a.soleOwnerOf.join(", ")}. Transfer ownership first, or this is refused.`] : []),
                ...(!a.emailIsPlaceholder ? [`An email goes to ${a.email} with a link to cancel.`] : []),
              ],
            })
          }
          run={async (reason, confirm) => actionOutcome(await adminScheduleDeletion({ userId: a.id, reason, confirm }), (d) => (d.alreadyScheduled ? "It was already scheduled." : `Deletion scheduled for ${new Date(d.dueAt).toLocaleDateString("en-ZA")}.`))}
        />
      );
    case "cancelDeletion":
      return (
        <ActionDialog
          {...common}
          title="Cancel deletion"
          description="The account stays, and they can sign in again."
          submitLabel="Cancel deletion"
          loadPreview={async () => preview({ changes: [{ label: "Status", before: status, after: "Active" }], undoable: true })}
          run={async (reason) => actionOutcome(await adminCancelDeletion({ userId: a.id, reason }), "Deletion cancelled.")}
        />
      );
    case "deleteNow":
      return (
        <ActionDialog
          {...common}
          destructive
          title={`Delete ${a.name} now`}
          description="Anonymises the account straight away: name, email, answers and messages are removed. Invoices, payments and audit rows stay, under “Former user”."
          submitLabel="Delete permanently"
          loadPreview={async () =>
            preview({
              changes: [
                { label: "Account", before: who, after: "Former user (anonymised)" },
                { label: "Sign-in", before: "possible", after: "never again" },
              ],
              undoable: false,
              undoHint: "There is no restore after deletion.",
              confirmText: a.confirmToken,
              warnings: [
                ...(a.soleOwnerOf.length ? [`They're the only owner of ${a.soleOwnerOf.join(", ")}. Transfer ownership first, or this is refused.`] : []),
                "Deleting now needs a second admin's approval. Nothing changes until another admin approves it on Approvals.",
              ],
            })
          }
          run={async (reason, confirm) => actionOutcome(await adminDeleteNow({ userId: a.id, reason, confirm }), "Account deleted.")}
          onDone={(r) => (isPendingText(r.ok) ? null : router.push(adminRoutes.accounts))}
        />
      );
  }
}
