/**
 * /dashboard/admin/ops/rate-limits: request counters touched recently,
 * busiest first (contracts/admin.md 5, adminListRateLimits). Clear one for
 * someone locked out by too many tries.
 */

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { Day } from "@/components/admin/money/money-bits";
import { ClearRateLimit } from "@/components/admin/ops/ops-actions";
import { RATE_LIMIT_FILTERS } from "@/components/admin/ops/ops-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, type RawParams } from "@/components/admin/url-state";
import { adminListRateLimits } from "@/features/admin/console/ops-queries";

export const metadata = { title: "Rate limits · Nexa admin" };

const WITHIN = [
  { value: "15", label: "Last 15 minutes" },
  { value: "60", label: "Last hour" },
  { value: "360", label: "Last 6 hours" },
  { value: "1440", label: "Last day" },
];

export default async function RateLimitsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.rateLimits);
  const f = readFilters(await searchParams, RATE_LIMIT_FILTERS);
  const rows = await adminListRateLimits({ q: f.q, withinMinutes: Number(f.within ?? "60"), limit: 100 });

  return (
    <AdminFrame section="ops" crumbs={[{ label: "Rate limits" }]} title="Rate limits" description="Request counters for sign-in, sign-up and other limited routes, busiest first. The key shows the route and the address or account it counts.">
      <FilterBar searchLabel="Part of the key: an IP, email or route" selects={[{ key: "within", label: "Touched in", emptyLabel: "Last hour", options: WITHIN.filter((w) => w.value !== "60") }]} />
      <MiniTable
        label="Rate limits"
        headers={["Key", "Requests", "Last request", ""]}
        align={[undefined, "right"]}
        empty="No counters touched in this window."
        rows={rows.map((r) => ({
          key: r.id,
          cells: [<code key="k" className="text-xs break-all">{r.key}</code>, r.count.toLocaleString("en-ZA"), <Day key="l" iso={r.lastRequestAt} ctx={ctx} time />, perms.ops ? <ClearRateLimit key="c" limit={{ id: r.id, key: r.key, count: r.count }} /> : null],
        }))}
      />
    </AdminFrame>
  );
}
