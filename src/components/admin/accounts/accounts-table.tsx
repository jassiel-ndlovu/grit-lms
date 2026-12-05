"use client";

/**
 * The accounts list's table with its bulk actions. Bulk actions are the
 * undoable ones only (suspend, unsuspend, sign out everywhere, password
 * reset email, mark email verified); anything destructive is done one
 * account at a time from the account page, with typed confirmation.
 * Each selected account gets its own call and audit row, with one reason.
 */

import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  adminForcePasswordReset,
  adminRevokeSessions,
  adminSetEmailVerified,
  adminSuspendUser,
  adminUnsuspendUser,
} from "@/features/admin/console/account-actions";

import { ActionDialog } from "../action-dialog";
import { actionOutcome, type SafeActionResult } from "../action-result";
import { AdminTable, type AdminColumn, type AdminRow } from "../admin-table";
import type { ActionChange, ActionPreview } from "../dialog-rules";

type Who = { id: string; label: string; status: string };

const BULK = {
  suspend: {
    title: "Suspend accounts",
    verb: "Suspend",
    done: "suspended",
    undoable: true,
    undoHint: "Unsuspend them from the list or each account page.",
    change: (w: Who) => ({ label: w.label, before: w.status, after: "suspended, signed out" }),
    run: (userId: string, reason: string) => adminSuspendUser({ userId, until: null, reason }) as Promise<SafeActionResult<unknown>>,
  },
  unsuspend: {
    title: "Unsuspend accounts",
    verb: "Unsuspend",
    done: "unsuspended",
    undoable: true,
    undoHint: "Suspend them again.",
    change: (w: Who) => ({ label: w.label, before: w.status, after: "active" }),
    run: (userId: string, reason: string) => adminUnsuspendUser({ userId, reason }) as Promise<SafeActionResult<unknown>>,
  },
  revoke: {
    title: "Sign out everywhere",
    verb: "Sign out",
    done: "signed out",
    undoable: false,
    undoHint: "They just sign in again; nothing else changes.",
    change: (w: Who) => ({ label: w.label, before: "signed in", after: "every session ended" }),
    run: (userId: string, reason: string) => adminRevokeSessions({ userId, reason }) as Promise<SafeActionResult<unknown>>,
  },
  reset: {
    title: "Send password reset emails",
    verb: "Reset passwords",
    done: "sent a reset",
    undoable: false,
    undoHint: "Their old passwords stop working at once. Accounts without an email get no code here: do those one at a time.",
    change: (w: Who) => ({ label: w.label, before: "password set", after: "password cleared, reset email sent" }),
    run: (userId: string, reason: string) => adminForcePasswordReset({ userId, sendEmail: true, reason }) as Promise<SafeActionResult<unknown>>,
  },
  verify: {
    title: "Mark emails verified",
    verb: "Mark verified",
    done: "marked verified",
    undoable: true,
    undoHint: "Mark them unverified from each account page.",
    change: (w: Who) => ({ label: w.label, before: "not verified", after: "verified" }),
    run: (userId: string, reason: string) => adminSetEmailVerified({ userId, verified: true, reason }) as Promise<SafeActionResult<unknown>>,
  },
} as const;
type BulkKey = keyof typeof BULK;

const SHOWN = 12;

export function AccountsTable({
  columns,
  rows,
  csvHeaders,
  who,
  olderHref,
  newestHref,
  exportHref,
  canAct = true,
}: {
  columns: AdminColumn[];
  rows: AdminRow[];
  csvHeaders: string[];
  who: Who[];
  olderHref: string | null;
  newestHref: string | null;
  exportHref: string;
  /** admin.accounts: shows the bulk actions. */
  canAct?: boolean;
}) {
  const [open, setOpen] = React.useState<{ key: BulkKey; ids: string[] } | null>(null);
  const byId = React.useMemo(() => new Map(who.map((w) => [w.id, w])), [who]);

  return (
    <>
      <AdminTable
        label="Accounts"
        columns={columns}
        rows={rows}
        csvHeaders={csvHeaders}
        olderHref={olderHref}
        newestHref={newestHref}
        exportHref={exportHref}
        empty={<p className="text-muted-foreground border-border rounded-md border border-dashed p-6 text-center text-sm">No accounts match these filters. Clear a filter or search by part of the email.</p>}
        bulk={!canAct ? undefined : (ids) => (
          <>
            {(Object.keys(BULK) as BulkKey[]).map((k) => (
              <Button key={k} type="button" size="sm" variant={k === "suspend" ? "destructive" : "outline"} onClick={() => setOpen({ key: k, ids })}>
                {BULK[k].verb}
              </Button>
            ))}
          </>
        )}
      />
      {open ? (
        <ActionDialog
          open
          onOpenChange={(o) => (o ? null : setOpen(null))}
          title={`${BULK[open.key].title} (${open.ids.length})`}
          description="Each account gets its own audit row with this reason. Accounts that are already this way are skipped."
          submitLabel={`${BULK[open.key].verb} ${open.ids.length}`}
          destructive={open.key === "suspend" || open.key === "reset"}
          previewKey={`${open.key}:${open.ids.join(",")}`}
          loadPreview={async (): Promise<ActionPreview> => {
            const b = BULK[open.key];
            const list = open.ids.map((id) => byId.get(id) ?? { id, label: id, status: "?" });
            const changes: ActionChange[] = list.slice(0, SHOWN).map((w) => b.change(w));
            if (list.length > SHOWN) changes.push({ label: `and ${list.length - SHOWN} more`, before: null, after: null });
            return { changes, undoable: b.undoable, undoHint: b.undoHint, warnings: [] };
          }}
          run={async (reason) => {
            const b = BULK[open.key];
            const failed: string[] = [];
            let done = 0;
            for (const id of open.ids) {
              const out = actionOutcome(await b.run(id, reason), "ok");
              if ("error" in out) failed.push(`${byId.get(id)?.label ?? id}: ${out.error}`);
              else done++;
            }
            if (done === 0) return { error: `None were ${b.done}. ${failed.slice(0, 3).join(" · ")}` };
            return {
              ok: failed.length
                ? `${done} of ${open.ids.length} ${b.done}. ${failed.length} failed: ${failed.slice(0, 3).join(" · ")}`
                : `${done} ${done === 1 ? "account" : "accounts"} ${b.done}.`,
            };
          }}
        />
      ) : null}
    </>
  );
}
