/**
 * /dashboard/admin/support/times: how fast queries are answered and
 * resolved, by topic, by who answers or by assignee (contracts/admin.md
 * 8.14a, adminSupportMetrics). Business hours; the last 30 days unless
 * dates are chosen.
 */

import { AdminFrame } from "@/components/admin/admin-frame";
import { FilterBar } from "@/components/admin/filter-bar";
import { MiniTable } from "@/components/admin/mini-table";
import { METRIC_FILTERS, METRIC_GROUPS, ROUTE_LABEL, TOPIC_SHORT, businessWords, type SupportTopicKey } from "@/components/admin/privacy/privacy-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, type RawParams } from "@/components/admin/url-state";
import { adminSupportMetrics } from "@/features/admin/console/privacy-queries";

export const metadata = { title: "Support times · Nexa admin" };

export default async function SupportTimesPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  await requireAdminPage(adminRoutes.supportTimes);
  const f = readFilters(await searchParams, METRIC_FILTERS);
  const groupBy = (f.groupBy ?? "topic") as keyof typeof METRIC_GROUPS;
  const from = f.from ? `${f.from}T00:00:00+02:00` : undefined;
  const to = f.to ? `${f.to}T23:59:59+02:00` : undefined;
  const result = await adminSupportMetrics({ from, to, groupBy }).then(
    (rows) => ({ rows, error: null as string | null }),
    (e: Error) => ({ rows: [], error: e.message }),
  );
  const groupLabel = (r: { key: string; label: string }) =>
    groupBy === "topic" ? TOPIC_SHORT[r.key as SupportTopicKey] ?? r.label : groupBy === "route" ? ROUTE_LABEL[r.key as keyof typeof ROUTE_LABEL] ?? r.label : r.label;
  const total = result.rows.reduce((t, r) => ({ q: t.q + r.queries, b: t.b + r.breaches }), { q: 0, b: 0 });

  return (
    <AdminFrame
      section="ops"
      crumbs={[{ label: "Support times" }]}
      title="Support times"
      description={`How long queries waited for a first reply and to be resolved, in business hours (weekdays 08:00 to 17:00), ${f.from || f.to ? "in the dates chosen" : "over the last 30 days"}. The targets are a first reply within 1 business day and a resolution within 5.`}
    >
      <FilterBar
        searchKey={null}
        selects={[{ key: "groupBy", label: "Group by", emptyLabel: METRIC_GROUPS.topic, options: (["route", "assignee"] as const).map((g) => ({ value: g, label: METRIC_GROUPS[g] })) }]}
        dates={[
          { key: "from", label: "From" },
          { key: "to", label: "To" },
        ]}
      />
      {result.error ? (
        <p role="alert" className="text-destructive text-sm">{result.error}.</p>
      ) : (
        <p className="text-sm">
          {total.q.toLocaleString("en-ZA")} {total.q === 1 ? "query" : "queries"}; {total.b.toLocaleString("en-ZA")} missed a target.
        </p>
      )}
      <MiniTable
        label={`Support times by ${METRIC_GROUPS[groupBy].toLowerCase()}`}
        headers={[METRIC_GROUPS[groupBy], "Queries", "First reply, typical", "First reply, slowest 1 in 10", "Resolved, typical", "Missed a target"]}
        align={[undefined, "right", "right", "right", "right", "right"]}
        empty="No queries in this range."
        rows={result.rows.map((r) => ({
          key: r.key,
          cells: [groupLabel(r), r.queries.toLocaleString("en-ZA"), businessWords(r.medianFirstReplyMinutes), businessWords(r.p90FirstReplyMinutes), businessWords(r.medianResolveMinutes), r.breaches.toLocaleString("en-ZA")],
        }))}
      />
      <p className="text-muted-foreground text-xs">Typical is the median. Reads at most 5,000 queries.</p>
    </AdminFrame>
  );
}
