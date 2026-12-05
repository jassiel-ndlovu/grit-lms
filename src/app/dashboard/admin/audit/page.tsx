/**
 * /dashboard/admin/audit: the global audit log (contracts/admin.md 5,
 * adminQueryAudit). Filters in the URL: action prefix, actor, viewing-as
 * admin, workspace, target and dates. Rows expand to their JSON. CSV of
 * every matching row comes from A's export route.
 */

import Link from "next/link";

import { exportHref } from "@/components/admin/accounts/account-labels";
import { AdminFrame } from "@/components/admin/admin-frame";
import type { AdminColumn, AdminRow } from "@/components/admin/admin-table";
import { AdminTable } from "@/components/admin/admin-table";
import { toAuditEntry } from "@/components/admin/audit-timeline";
import { FilterBar } from "@/components/admin/filter-bar";
import { CopyId, JsonPane } from "@/components/admin/raw";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { hasFilters, readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { adminAuditActions, adminQueryAudit } from "@/features/admin/console/account-queries";
import { formatDateTime } from "@/lib/datetime";

export const metadata = { title: "Audit log · Nexa admin" };

const FILTERS = {
  action: { kind: "text", max: 80 },
  actorUserId: { kind: "id" },
  impersonatorUserId: { kind: "id" },
  workspaceId: { kind: "id" },
  targetType: { kind: "text", max: 40 },
  targetId: { kind: "id" },
  from: { kind: "date" },
  to: { kind: "date" },
  cursor: { kind: "text", max: 200 },
} as const;

const COLUMNS: AdminColumn[] = [{ header: "When" }, { header: "Action" }, { header: "Who" }, { header: "Target", hideBelow: "md" }, { header: "Workspace", hideBelow: "lg" }, { header: "Reason and details" }];

/** "admin.user.suspend" → its prefixes, so the select can pick a whole family. */
function actionOptions(actions: string[]) {
  const families = new Set<string>();
  for (const a of actions) {
    const parts = a.split(".");
    for (let i = 1; i < parts.length; i++) families.add(`${parts.slice(0, i).join(".")}.`);
  }
  return [...[...families].sort().map((f) => ({ value: f, label: `${f}*` })), ...actions.sort().map((a) => ({ value: a, label: a }))];
}

export default async function AdminAuditPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx } = await requireAdminPage(adminRoutes.audit());
  const f = readFilters(await searchParams, FILTERS);
  const [page, actions] = await Promise.all([
    adminQueryAudit({
      action: f.action,
      actorUserId: f.actorUserId,
      impersonatorUserId: f.impersonatorUserId,
      workspaceId: f.workspaceId,
      targetType: f.targetType,
      targetId: f.targetId,
      from: f.from,
      to: f.to ? `${f.to}T23:59:59.999Z` : undefined,
      cursor: f.cursor,
      limit: 100,
    }),
    adminAuditActions(),
  ]);
  const base = adminRoutes.audit();
  const filterLink = (patch: Record<string, string>) => withFilters(base, f, patch);

  const rows: AdminRow[] = page.rows.map((r) => {
    const e = toAuditEntry(r);
    return {
      id: e.id,
      cells: [
        <span key="t" className="text-xs whitespace-nowrap tabular-nums">{formatDateTime(e.at, ctx)}</span>,
        <Link key="a" href={filterLink({ action: e.action })} className="hover:underline"><code className="text-xs">{e.action}</code></Link>,
        <span key="w" className="text-xs">
          {e.impersonator ? (
            <>
              <Link className="hover:underline" href={filterLink({ impersonatorUserId: e.impersonator.id })}>{e.impersonator.name}</Link> <span className="text-muted-foreground">as</span>{" "}
            </>
          ) : null}
          <Link className="hover:underline" href={filterLink({ actorUserId: e.actor.id })}>{e.actor.name}</Link>
        </span>,
        <span key="g" className="text-xs">
          <Link className="text-muted-foreground hover:underline" href={filterLink({ targetType: e.targetType })}>{e.targetType}</Link>{" "}
          {e.targetId ? <Link className="font-mono hover:underline" href={filterLink({ targetId: e.targetId })}>{e.targetId.slice(0, 12)}…</Link> : null}
        </span>,
        e.workspace ? <Link key="ws" className="text-xs hover:underline" href={filterLink({ workspaceId: e.workspace.id })}>{e.workspace.name}</Link> : <span key="ws" className="text-muted-foreground text-xs">—</span>,
        <div key="d" className="min-w-64 space-y-1">
          {e.reason ? <p className="text-sm">&ldquo;{e.reason}&rdquo;</p> : null}
          {e.data != null ? <JsonPane value={e.data} title="Details" /> : null}
          <CopyId id={e.id} label="audit id" />
        </div>,
      ],
      csv: [e.at, e.action, e.actor.id, e.actor.name, e.impersonator?.id ?? null, e.targetType, e.targetId, e.workspace?.id ?? null, e.reason, JSON.stringify(e.data ?? null)],
    };
  });

  return (
    <AdminFrame section="audit" title="Audit log" description="Every admin action, viewing-as session, role change and money action on Nexa: who, when, to what, and why. It can't be edited or deleted.">
      <FilterBar
        searchKey={null}
        selects={[{ key: "action", label: "Action", options: actionOptions(actions) }]}
        dates={[
          { key: "from", label: "From" },
          { key: "to", label: "To" },
        ]}
      />
      {hasFilters({ ...f, action: undefined, from: undefined, to: undefined }) ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          Only rows with
          {(["actorUserId", "impersonatorUserId", "workspaceId", "targetType", "targetId"] as const).map((k) =>
            f[k] ? (
              <Link key={k} href={filterLink({ [k]: "" })} className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs hover:line-through" title="Remove this filter">
                {k}={f[k]} ✕
              </Link>
            ) : null,
          )}
        </p>
      ) : null}
      <AdminTable
        label="Audit log"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["at", "action", "actorId", "actor", "impersonatorId", "targetType", "targetId", "workspaceId", "reason", "data"]}
        exportHref={exportHref("audit", { ...f, to: f.to ? `${f.to}T23:59:59.999Z` : undefined })}
        olderHref={page.nextCursor ? filterLink({ cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<p className="text-muted-foreground border-border rounded-md border border-dashed p-6 text-center text-sm">Nothing recorded matches these filters.</p>}
      />
    </AdminFrame>
  );
}
