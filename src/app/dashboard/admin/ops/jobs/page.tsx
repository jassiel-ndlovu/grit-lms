/**
 * /dashboard/admin/ops/jobs: scheduled job runs (contracts/admin.md 5,
 * adminListJobRuns), with each run's result as JSON. CSV kind `job-runs`.
 */

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { Day, EmptyNote } from "@/components/admin/money/money-bits";
import { moneyExportHref, yesNo } from "@/components/admin/money/money-labels";
import { JOB_RUN_FILTERS } from "@/components/admin/ops/ops-labels";
import { JsonPane } from "@/components/admin/raw";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { StatusChip } from "@/components/shell/status-chip";
import { adminJobHealth, adminListJobRuns } from "@/features/admin/console/ops-queries";

export const metadata = { title: "Job runs · Nexa admin" };

const COLUMNS: AdminColumn[] = [{ header: "Started" }, { header: "Job" }, { header: "Trigger", hideBelow: "md" }, { header: "Result" }, { header: "Took", align: "right", hideBelow: "md" }, { header: "Error and output" }];

function took(start: string, end: string | null): string {
  if (!end) return "—";
  const ms = new Date(end).getTime() - new Date(start).getTime();
  return ms < 1000 ? `${ms} ms` : ms < 120_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`;
}

export default async function JobRunsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx } = await requireAdminPage(adminRoutes.jobs);
  const f = readFilters(await searchParams, JOB_RUN_FILTERS);
  const [page, health] = await Promise.all([adminListJobRuns({ job: f.job, ok: yesNo(f.ok), cursor: f.cursor, limit: 50 }), adminJobHealth()]);
  const base = adminRoutes.jobs;

  const rows: AdminRow[] = page.rows.map((r) => ({
    id: r.id,
    tone: r.ok === false ? "danger" : undefined,
    cells: [
      <Day key="s" iso={r.startedAt} ctx={ctx} time />,
      <code key="j" className="text-xs">{r.job}</code>,
      r.trigger.toLowerCase(),
      r.ok === null ? <StatusChip key="o" tone="info">Running</StatusChip> : r.ok ? <StatusChip key="o" tone="success">Succeeded</StatusChip> : <StatusChip key="o" tone="danger">Failed</StatusChip>,
      <span key="t" className="tabular-nums text-xs">{took(r.startedAt, r.finishedAt)}</span>,
      <div key="d" className="min-w-56 space-y-1">
        {r.error ? <p className="text-destructive text-xs">{r.error}</p> : null}
        {r.result != null ? <JsonPane value={r.result} title="Output" /> : null}
      </div>,
    ],
    csv: [r.startedAt, r.job, r.trigger, r.ok === null ? "" : r.ok ? "true" : "false", r.finishedAt, r.error, JSON.stringify(r.result ?? null), r.id],
  }));

  return (
    <AdminFrame section="ops" crumbs={[{ label: "Job runs" }]} title="Job runs" description="Every run of a scheduled job, newest first.">
      <FilterBar
        searchKey={null}
        selects={[
          { key: "job", label: "Job", options: health.map((j) => ({ value: j.job, label: j.job })) },
          { key: "ok", label: "Result", options: [{ value: "yes", label: "Succeeded" }, { value: "no", label: "Failed" }] },
        ]}
      />
      <AdminTable
        label="Job runs"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["startedAt", "job", "trigger", "ok", "finishedAt", "error", "result", "id"]}
        csvName="job-runs"
        exportHref={moneyExportHref("job-runs", f)}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>No runs match these filters.</EmptyNote>}
      />
    </AdminFrame>
  );
}
