/**
 * /dashboard/admin/workspaces: every workspace (contracts/admin.md 3.3,
 * adminSearchWorkspaces). Filters in the URL, bulk pause and resume, CSV,
 * and New workspace.
 */

import Link from "next/link";

import { exportHref } from "@/components/admin/accounts/account-labels";
import { AdminFrame } from "@/components/admin/admin-frame";
import type { AdminColumn, AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { CopyId } from "@/components/admin/raw";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { CreateWorkspaceDialog } from "@/components/admin/workspaces/create-workspace-dialog";
import { BILLING_STATES, BILLING_STATE_LABEL, KIND_WS_LABEL, TIERS, WORKSPACE_FILTERS, stateLabel, stateTone, workspaceQueryInput } from "@/components/admin/workspaces/workspace-labels";
import { WorkspacesTable } from "@/components/admin/workspaces/workspaces-table";
import { StatusChip } from "@/components/shell/status-chip";
import { Badge } from "@/components/ui/badge";
import { adminSearchWorkspaces } from "@/features/admin/console/account-queries";
import { formatDate } from "@/lib/datetime";

export const metadata = { title: "Workspaces · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Name" },
  { header: "Kind", hideBelow: "md" },
  { header: "Billing" },
  { header: "Owner", hideBelow: "lg" },
  { header: "Staff", align: "right", hideBelow: "md" },
  { header: "Students", align: "right" },
  { header: "Created", hideBelow: "lg" },
  { header: "Id", hideBelow: "lg" },
];

export default async function AdminWorkspacesPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.workspaces);
  const f = readFilters(await searchParams, WORKSPACE_FILTERS);
  const page = await adminSearchWorkspaces(workspaceQueryInput(f));

  const rows: AdminRow[] = page.rows.map((w) => ({
    id: w.id,
    href: adminRoutes.workspace(w.id),
    tone: w.suspendedAt ? "danger" : w.state === "CANCELLED" ? "muted" : undefined,
    cells: [
      <div key="n">
        <Link href={adminRoutes.workspace(w.id)} className="font-medium hover:underline">{w.name}</Link>
        <p className="text-muted-foreground font-mono text-xs">{w.slug}</p>
      </div>,
      KIND_WS_LABEL[w.kind],
      <span key="s" className="flex flex-wrap gap-1">
        <StatusChip tone={stateTone(w.state)}>{stateLabel(w.state)}</StatusChip>
        {w.suspendedAt ? <Badge variant="destructive">Paused</Badge> : null}
      </span>,
      <span key="o" className="text-xs">{w.ownerEmail ?? "—"}</span>,
      w.members,
      w.students,
      <span key="c" className="text-xs tabular-nums">{formatDate(w.createdAt, ctx)}</span>,
      <CopyId key="id" id={w.id} label="workspace id" />,
    ],
    csv: [w.id, w.slug, w.name, w.kind, w.state, w.suspendedAt, w.ownerEmail, w.members, w.students, w.createdAt],
  }));

  return (
    <AdminFrame
      section="workspaces"
      title="Workspaces"
      description="Every solo tutor's and organisation's workspace: billing, people, courses, payouts and usage. Open one to act on it."
      actions={perms.accounts ? <CreateWorkspaceDialog /> : null}
    >
      <FilterBar
        searchLabel="Name, slug, owner email or id"
        selects={[
          { key: "kind", label: "Kind", options: [{ value: "ORGANISATION", label: "Organisation" }, { value: "SOLO", label: "Solo tutor" }] },
          { key: "state", label: "Billing", options: BILLING_STATES.map((s) => ({ value: s, label: BILLING_STATE_LABEL[s] })) },
          { key: "tier", label: "Has a course on", options: TIERS.map((t) => ({ value: t, label: t[0] + t.slice(1).toLowerCase() })) },
          { key: "suspended", label: "Paused", options: [{ value: "yes", label: "Paused" }, { value: "no", label: "Running" }] },
        ]}
      />
      <WorkspacesTable
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["id", "slug", "name", "kind", "state", "suspendedAt", "ownerEmail", "members", "students", "createdAt"]}
        who={page.rows.map((w) => ({ id: w.id, name: w.name, suspended: Boolean(w.suspendedAt) }))}
        olderHref={page.nextCursor ? withFilters(adminRoutes.workspaces, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(adminRoutes.workspaces, f, { cursor: undefined }) : null}
        exportHref={exportHref("workspaces", { ...f, suspended: f.suspended === "yes" ? "true" : f.suspended === "no" ? "false" : undefined })}
        canAct={perms.accounts}
      />
    </AdminFrame>
  );
}
