/**
 * /dashboard/admin/money: revenue (contracts/admin.md 4.7, 8.8a). Recurring
 * revenue per month (adminRevenueMetrics) with its movements, revenue kept
 * and lost, and money in and out per day or month (adminCollections). Each
 * chart has a table of the same numbers under it and a CSV (kinds `revenue`
 * and `collections`). A Super admin can freeze ended months still computed
 * live.
 */

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { ColumnChart, type ColumnPoint } from "@/components/admin/money/column-chart";
import { FreezeRevenue } from "@/components/admin/money/books-actions";
import { bpsPercent } from "@/components/admin/money/books-labels";
import { Rand } from "@/components/admin/money/money-bits";
import { endOfDay, fillBuckets, moneyExportHref, saBucket } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, type RawParams } from "@/components/admin/url-state";
import { FilterBar } from "@/components/admin/filter-bar";
import { PageSection } from "@/components/shell/page-frame";
import { Button } from "@/components/ui/button";
import { adminRevenueMetrics } from "@/features/admin/console/books-queries";
import { adminCollections } from "@/features/admin/console/money-queries";
import { formatRand } from "@/features/courses/lib/billing-ui";

export const metadata = { title: "Revenue · Nexa admin" };

const FILTERS = {
  months: { kind: "enum", values: ["6", "12", "24", "36"] },
  groupBy: { kind: "enum", values: ["day", "month"] },
  from: { kind: "date" },
  to: { kind: "date" },
} as const;

const monthName = (key: string, style: "short" | "long") =>
  new Intl.DateTimeFormat("en-ZA", { month: style, ...(style === "long" ? { year: "numeric" } : {}), timeZone: "UTC" }).format(new Date(`${key}-01T00:00:00Z`));
const dayName = (key: string) => new Intl.DateTimeFormat("en-ZA", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${key}T00:00:00Z`));

function Figure({ label, value, note }: { label: string; value: React.ReactNode; note?: string }) {
  return (
    <div className="border-border bg-card rounded-lg border p-4">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {note ? <p className="text-muted-foreground mt-0.5 text-xs">{note}</p> : null}
    </div>
  );
}

export default async function RevenuePage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { perms } = await requireAdminPage(adminRoutes.money);
  const f = readFilters(await searchParams, FILTERS);
  const months = Number(f.months ?? "12");
  const groupBy = (f.groupBy ?? "day") as "day" | "month";
  const to = endOfDay(f.to);

  const [mrr, collections] = await Promise.all([
    adminRevenueMetrics({ months }),
    adminCollections({ from: f.from, to, groupBy }).then(
      (rows) => ({ rows, error: null as string | null }),
      (e: Error) => ({ rows: [] as Awaited<ReturnType<typeof adminCollections>>, error: e.message }),
    ),
  ]);

  const series = mrr;
  // The headline figures use the last full month; the month in progress
  // would show as a drop to nothing. The chart still shows it, marked "so far".
  const thisMonth = saBucket(new Date(), "month");
  const full = series.filter((m) => m.month < thisMonth);
  const now = full[full.length - 1];
  const prev = full[full.length - 2];
  const change = now && prev ? now.mrrCents - prev.mrrCents : 0;
  const nowName = now ? monthName(now.month, "long") : "";
  // Ended months still computed live can be frozen by a Super admin.
  const liveMonths = full.filter((m) => m.live).map((m) => m.month);

  const mrrPoints: ColumnPoint[] = series.map((m) => ({
    key: m.month,
    label: monthName(m.month, "short"),
    value: m.mrrCents,
    title: `${monthName(m.month, "long")}${m.month === thisMonth ? " (so far)" : ""}`,
    valueText: formatRand(m.mrrCents),
    details: [`${m.workspaces} paying workspaces`, `New ${formatRand(m.newCents)}`, `Churned ${formatRand(m.churnCents)}`, m.live ? "Computed now" : "Frozen"],
  }));

  const nowMs = Date.now();
  const rangeFrom = f.from ? new Date(`${f.from}T00:00:00+02:00`) : new Date(nowMs - 30 * 86_400_000);
  const rangeTo = f.to ? new Date(`${f.to}T23:59:59+02:00`) : new Date(nowMs);
  const buckets = collections.error
    ? []
    : fillBuckets(collections.rows, rangeFrom, rangeTo, groupBy, (bucket) => ({ bucket, platformCents: 0, feesCents: 0, commissionCents: 0, refundsCents: 0, offsiteCents: 0 }));
  const inOf = (c: (typeof collections.rows)[number]) => c.platformCents + c.feesCents + c.offsiteCents;
  const totals = collections.rows.reduce(
    (t, c) => ({ in: t.in + inOf(c), refunds: t.refunds + c.refundsCents, commission: t.commission + c.commissionCents }),
    { in: 0, refunds: 0, commission: 0 },
  );
  const collPoints: ColumnPoint[] = buckets.map((c) => ({
    key: c.bucket,
    label: groupBy === "month" ? monthName(c.bucket, "short") : dayName(c.bucket),
    value: inOf(c),
    title: groupBy === "month" ? monthName(c.bucket, "long") : dayName(c.bucket),
    valueText: formatRand(inOf(c)),
    details: [`Platform ${formatRand(c.platformCents)}`, `Parent fees ${formatRand(c.feesCents)}`, `Outside Nexa ${formatRand(c.offsiteCents)}`, `Refunds ${formatRand(c.refundsCents)}`],
  }));

  return (
    <AdminFrame section="money" title="Revenue" description="What workspaces pay Nexa each month, and all money in and out. Days and months are South African time.">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Figure label={`Recurring, ${nowName}`} value={formatRand(now?.mrrCents ?? 0)} note={prev ? `${change >= 0 ? "Up" : "Down"} ${formatRand(Math.abs(change))} on ${monthName(prev.month, "long")}` : undefined} />
        <Figure label={`Paying workspaces, ${nowName}`} value={(now?.workspaces ?? 0).toLocaleString("en-ZA")} />
        <Figure label={`Net revenue kept, ${nowName}`} value={bpsPercent(now?.nrrBps)} note="What workspaces paying a year earlier pay now, against then" />
        <Figure label={`Lost on the month before, ${nowName}`} value={bpsPercent(now?.grossChurnBps)} note={now ? `Churned ${formatRand(now.churnCents)}, down ${formatRand(now.contractionCents)}` : undefined} />
      </div>

      <FilterBar
        searchKey={null}
        selects={[
          { key: "months", label: "Recurring revenue over", emptyLabel: "12 months", options: ["6", "24", "36"].map((m) => ({ value: m, label: `${m} months` })) },
          { key: "groupBy", label: "Money in and out by", emptyLabel: "Day", options: [{ value: "month", label: "Month" }] },
        ]}
        dates={[
          { key: "from", label: "Money from" },
          { key: "to", label: "Money to" },
        ]}
      />

      <PageSection
        title={`Recurring revenue per month, last ${months} months`}
        description="Each workspace's latest paid renewal whose period was running that month, with add-ons and discounts. Comped workspaces count nothing. Past months are frozen once they end; a month marked live is computed now."
        actions={
          <div className="flex gap-2">
            {perms.staff && liveMonths.length ? <FreezeRevenue liveMonths={liveMonths} /> : null}
            <Button asChild size="sm" variant="outline">
              <a href={moneyExportHref("revenue", { months: String(months) })}>Download CSV</a>
            </Button>
          </div>
        }
      >
        <ColumnChart label={`Recurring revenue per month, last ${months} months`} points={mrrPoints} />
        <details className="mt-3">
          <summary className="text-muted-foreground cursor-pointer text-sm">Show as a table</summary>
          <MiniTable
            label="Recurring revenue per month"
            headers={["Month", "Recurring", "Workspaces", "New", "Up", "Down", "Churned", "Back", "Revenue kept", "Lost"]}
            align={[undefined, "right", "right", "right", "right", "right", "right", "right", "right", "right"]}
            empty="No paid invoices yet."
            rows={[...series].reverse().map((m) => ({
              key: m.month,
              cells: [
                `${monthName(m.month, "long")}${m.month === thisMonth ? " (so far)" : m.live ? " (live)" : ""}`,
                <Rand key="m" cents={m.mrrCents} />,
                m.workspaces,
                <Rand key="n" cents={m.newCents} dash />,
                <Rand key="e" cents={m.expansionCents} dash />,
                <Rand key="d" cents={m.contractionCents} dash />,
                <Rand key="c" cents={m.churnCents} dash />,
                <Rand key="r" cents={m.reactivationCents} dash />,
                bpsPercent(m.nrrBps),
                bpsPercent(m.grossChurnBps),
              ],
            }))}
          />
        </details>
      </PageSection>

      <section id="collections" className="scroll-mt-20">
        <PageSection
          title={`Money in, per ${groupBy}`}
          description={`Card payments for platform invoices, AI credits and parent fees, plus payments recorded outside Nexa. ${f.from || f.to ? "In the dates chosen." : "Last 30 days unless you pick dates."}`}
          actions={
            <Button asChild size="sm" variant="outline">
              <a href={moneyExportHref("collections", { from: f.from, to, groupBy })}>Download CSV</a>
            </Button>
          }
        >
          {collections.error ? (
            <p role="alert" className="text-destructive text-sm">{collections.error}. Pick a shorter range.</p>
          ) : (
            <>
              <div className="mb-3 grid gap-3 sm:grid-cols-3">
                <Figure label="Money in" value={formatRand(totals.in)} />
                <Figure label="Refunded" value={formatRand(totals.refunds)} />
                <Figure label="Nexa commission on parent fees" value={formatRand(totals.commission)} />
              </div>
              <ColumnChart label={`Money in per ${groupBy}`} points={collPoints} />
              <details className="mt-3">
                <summary className="text-muted-foreground cursor-pointer text-sm">Show as a table</summary>
                <MiniTable
                  label="Money in and out"
                  headers={[groupBy === "month" ? "Month" : "Day", "Platform", "Parent fees", "Commission", "Outside Nexa", "Refunds"]}
                  align={[undefined, "right", "right", "right", "right", "right"]}
                  empty="Nothing in this range."
                  rows={[...collections.rows].reverse().map((c) => ({
                    key: c.bucket,
                    cells: [
                      groupBy === "month" ? monthName(c.bucket, "long") : dayName(c.bucket),
                      <Rand key="p" cents={c.platformCents} dash />,
                      <Rand key="f" cents={c.feesCents} dash />,
                      <Rand key="c" cents={c.commissionCents} dash />,
                      <Rand key="o" cents={c.offsiteCents} dash />,
                      <Rand key="r" cents={c.refundsCents} dash />,
                    ],
                  }))}
                />
              </details>
            </>
          )}
        </PageSection>
      </section>
    </AdminFrame>
  );
}
