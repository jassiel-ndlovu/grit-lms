"use client";

/**
 * The workspaces list's table, with bulk pause and resume
 * (contracts/admin.md 3.3). Pausing makes a workspace read-only for
 * everyone in it, stops parent card payments and skips renewals; its
 * billing state is kept, and resuming restores everything.
 */

import * as React from "react";

import { Button } from "@/components/ui/button";
import { adminResumeWorkspace, adminSuspendWorkspace } from "@/features/admin/console/account-actions";

import { ActionDialog } from "../action-dialog";
import { actionOutcome } from "../action-result";
import { AdminTable, type AdminColumn, type AdminRow } from "../admin-table";

type Ws = { id: string; name: string; suspended: boolean };

export function WorkspacesTable(props: {
  columns: AdminColumn[];
  rows: AdminRow[];
  csvHeaders: string[];
  who: Ws[];
  olderHref: string | null;
  newestHref: string | null;
  exportHref: string;
  /** admin.accounts: shows the bulk actions. */
  canAct?: boolean;
}) {
  const { who, canAct = true, ...table } = props;
  const [open, setOpen] = React.useState<{ pause: boolean; ids: string[] } | null>(null);
  const byId = React.useMemo(() => new Map(who.map((w) => [w.id, w])), [who]);

  return (
    <>
      <AdminTable
        label="Workspaces"
        {...table}
        empty={<p className="text-muted-foreground border-border rounded-md border border-dashed p-6 text-center text-sm">No workspaces match these filters.</p>}
        bulk={!canAct ? undefined : (ids) => (
          <>
            <Button type="button" size="sm" variant="destructive" onClick={() => setOpen({ pause: true, ids })}>
              Pause
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setOpen({ pause: false, ids })}>
              Resume
            </Button>
          </>
        )}
      />
      {open ? (
        <ActionDialog
          open
          onOpenChange={(o) => (o ? null : setOpen(null))}
          destructive={open.pause}
          title={`${open.pause ? "Pause" : "Resume"} ${open.ids.length} ${open.ids.length === 1 ? "workspace" : "workspaces"}`}
          description={
            open.pause
              ? "Everyone in them can still see everything but can't make changes. Parents can't pay by card, API keys and webhooks stop, and renewals are skipped. Billing states are kept."
              : "They work as before, with the billing state they had."
          }
          submitLabel={open.pause ? "Pause" : "Resume"}
          previewKey={open.ids.join(",")}
          loadPreview={async () => {
            const list = open.ids.map((id) => byId.get(id) ?? { id, name: id, suspended: false });
            return {
              changes: list.slice(0, 12).map((w) => ({ label: w.name, before: w.suspended ? "paused" : "running", after: open.pause ? "paused" : "running" })),
              undoable: true,
              undoHint: open.pause ? "Resume them from here or each workspace page." : "Pause them again.",
              warnings: list.length > 12 ? [`And ${list.length - 12} more.`] : [],
            };
          }}
          run={async (reason) => {
            let done = 0;
            const failed: string[] = [];
            for (const id of open.ids) {
              const r = actionOutcome(await (open.pause ? adminSuspendWorkspace({ workspaceId: id, reason }) : adminResumeWorkspace({ workspaceId: id, reason })), "ok");
              if ("error" in r) failed.push(`${byId.get(id)?.name ?? id}: ${r.error}`);
              else done++;
            }
            if (done === 0) return { error: failed.slice(0, 3).join(" · ") };
            const verb = open.pause ? "paused" : "resumed";
            return { ok: failed.length ? `${done} ${verb}; ${failed.length} failed: ${failed.slice(0, 3).join(" · ")}` : `${done} ${verb}.` };
          }}
        />
      ) : null}
    </>
  );
}
