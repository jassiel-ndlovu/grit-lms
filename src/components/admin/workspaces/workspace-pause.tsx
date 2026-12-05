"use client";

/** Pause or resume one workspace from its page (contracts/admin.md 3.3). */

import { PauseCircle, PlayCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { adminResumeWorkspace, adminSuspendWorkspace } from "@/features/admin/console/account-actions";

import { ActionDialog } from "../action-dialog";
import { actionOutcome } from "../action-result";

export function WorkspacePause({ workspace }: { workspace: { id: string; name: string; paused: boolean; members: number } }) {
  if (workspace.paused) {
    return (
      <ActionDialog
        trigger={
          <Button type="button" size="sm" variant="outline">
            <PlayCircle aria-hidden className="size-4" /> Resume
          </Button>
        }
        title={`Resume ${workspace.name}`}
        description="Everyone in it can make changes again, parents can pay by card, and renewals carry on from its billing state."
        submitLabel="Resume"
        loadPreview={async () => ({ changes: [{ label: "Workspace", before: "paused", after: "running" }], undoable: true, undoHint: "Pause it again.", warnings: [] })}
        run={async (reason) => actionOutcome(await adminResumeWorkspace({ workspaceId: workspace.id, reason }), `${workspace.name} resumed.`)}
      />
    );
  }
  return (
    <ActionDialog
      trigger={
        <Button type="button" size="sm" variant="outline">
          <PauseCircle aria-hidden className="size-4" /> Pause
        </Button>
      }
      destructive
      title={`Pause ${workspace.name}`}
      description="For a dispute, abuse or a request from the owner. Nothing is deleted."
      submitLabel="Pause workspace"
      loadPreview={async () => ({
        changes: [
          { label: "Workspace", before: "running", after: "paused: everyone can see, nobody can change" },
          { label: "Parent card payments", before: "on", after: "refused" },
          { label: "API keys and webhooks", before: "on", after: "off" },
          { label: "Renewals", before: "on", after: "skipped" },
        ],
        undoable: true,
        undoHint: "Resume from this page; the billing state is kept.",
        warnings: [`${workspace.members} staff see a notice that Nexa paused it.`],
      })}
      run={async (reason) => actionOutcome(await adminSuspendWorkspace({ workspaceId: workspace.id, reason }), `${workspace.name} paused.`)}
    />
  );
}
