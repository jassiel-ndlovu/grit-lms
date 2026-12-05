/**
 * /dashboard/admin/ops/webhooks: deliveries to workspaces' webhook
 * endpoints (contracts/admin.md 5, adminListWebhookDeliveries). A failed
 * one can be retried while its endpoint is on. CSV kind
 * `webhook-deliveries`.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { Chip, Day, EmptyNote, IdFilterChips } from "@/components/admin/money/money-bits";
import { moneyExportHref, optionsOf } from "@/components/admin/money/money-labels";
import { RetryWebhook } from "@/components/admin/ops/ops-actions";
import { WEBHOOK_FILTERS, WEBHOOK_STATUS } from "@/components/admin/ops/ops-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { adminListWebhookDeliveries } from "@/features/admin/console/ops-queries";

export const metadata = { title: "Webhooks · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Queued" },
  { header: "Event" },
  { header: "Endpoint" },
  { header: "Status" },
  { header: "Tries", align: "right", hideBelow: "md" },
  { header: "Last response", hideBelow: "md" },
  { header: "Delivered", hideBelow: "lg" },
  { header: "" },
];

export default async function WebhooksPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.webhooks);
  const f = readFilters(await searchParams, WEBHOOK_FILTERS);
  const page = await adminListWebhookDeliveries({ status: f.status as never, workspaceId: f.workspaceId, endpointId: f.endpointId, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.webhooks;

  const rows: AdminRow[] = page.rows.map((d) => ({
    id: d.id,
    tone: d.status === "FAILED" ? "danger" : undefined,
    cells: [
      <Day key="a" iso={d.at} ctx={ctx} time />,
      <code key="e" className="text-xs">{d.event}</code>,
      <span key="u" className="flex flex-col gap-0.5">
        <Link className="max-w-64 truncate font-mono text-xs hover:underline" href={withFilters(base, f, { endpointId: d.endpoint.id })} title={d.endpoint.url}>{d.endpoint.url}</Link>
        <span className="text-muted-foreground text-xs">
          {d.endpoint.active ? "on" : `off${d.endpoint.disabledReason ? `: ${d.endpoint.disabledReason}` : ""}`} ·{" "}
          <Link className="hover:underline" href={adminRoutes.workspace(d.workspaceId)}>workspace</Link>
        </span>
      </span>,
      <Chip key="s" table={WEBHOOK_STATUS} value={d.status} />,
      <span key="n" className="tabular-nums">{d.attempts}</span>,
      <span key="l" className="text-xs">{d.lastStatus ?? "—"}{d.lastError ? <span className="text-destructive block line-clamp-2">{d.lastError}</span> : null}</span>,
      <Day key="dl" iso={d.deliveredAt} ctx={ctx} time />,
      perms.ops && d.status === "FAILED" && d.endpoint.active ? <RetryWebhook key="r" delivery={{ id: d.id, event: d.event, url: d.endpoint.url }} /> : null,
    ],
    csv: [d.at, d.event, d.endpoint.id, d.endpoint.url, d.status, d.attempts, d.lastStatus, d.lastError, d.deliveredAt, d.workspaceId, d.id],
  }));

  return (
    <AdminFrame section="ops" crumbs={[{ label: "Webhooks" }]} title="Webhooks" description="What Nexa sent to workspaces' own servers, newest first. A failing endpoint is retried with back-off, then turned off.">
      <FilterBar searchKey={null} selects={[{ key: "status", label: "Status", options: optionsOf(WEBHOOK_STATUS) }]} />
      <IdFilterChips base={base} f={f} keys={["workspaceId", "endpointId"]} lead="Only deliveries with" />
      <AdminTable
        label="Webhook deliveries"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["queuedAt", "event", "endpointId", "url", "status", "attempts", "lastStatus", "lastError", "deliveredAt", "workspaceId", "id"]}
        csvName="webhook-deliveries"
        exportHref={moneyExportHref("webhook-deliveries", f)}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>No webhook deliveries match these filters.</EmptyNote>}
      />
    </AdminFrame>
  );
}
