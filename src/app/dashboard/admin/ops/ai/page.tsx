/**
 * /dashboard/admin/ops/ai: AI use and cost across Nexa (contracts/admin.md
 * 8.11a): adminAiUsage grouped by workspace, feature, model or day, the top
 * spenders against their AI spend caps, and the cost settings. CSV kind
 * `ai-usage`. Cost is shown in rand at the console's rate, with US dollars
 * beside it.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { ColumnChart, type ColumnPoint } from "@/components/admin/money/column-chart";
import { Day, IdFilterChips, Rand } from "@/components/admin/money/money-bits";
import { fillBuckets, moneyExportHref } from "@/components/admin/money/money-labels";
import { AI_FILTERS, AI_GROUPS, aiFeatureLabel, compactCount, usd, zarRate } from "@/components/admin/ops/ai-labels";
import { EditAiAlertSettings } from "@/components/admin/ops/flag-actions";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { PageSection } from "@/components/shell/page-frame";
import { Button } from "@/components/ui/button";
import { adminAiTopSpenders, adminAiUsage, adminGetAiAlertSettings, type AiGroupBy } from "@/features/admin/console/usage-queries";
import { formatRand } from "@/features/courses/lib/billing-ui";

export const metadata = { title: "AI usage · Nexa admin" };

const dayName = (key: string) => new Intl.DateTimeFormat("en-ZA", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${key}T00:00:00Z`));

export default async function AiUsagePage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.aiUsage);
  const f = readFilters(await searchParams, AI_FILTERS);
  const groupBy = (f.groupBy ?? "workspace") as AiGroupBy;
  const from = f.from ? `${f.from}T00:00:00+02:00` : undefined;
  const to = f.to ? `${f.to}T23:59:59+02:00` : undefined;
  const [usage, top, settings] = await Promise.all([
    adminAiUsage({ from, to, groupBy, workspaceId: f.workspaceId }).then(
      (rows) => ({ rows, error: null as string | null }),
      (e: Error) => ({ rows: [] as Awaited<ReturnType<typeof adminAiUsage>>, error: e.message }),
    ),
    adminAiTopSpenders({ days: 30 }),
    adminGetAiAlertSettings(),
  ]);
  const rows = usage.rows;
  const total = rows.reduce((t, r) => ({ cents: t.cents + r.costCents, micro: t.micro + r.costMicroUsd, runs: t.runs + r.runs, tokens: t.tokens + r.inputTokens + r.outputTokens }), { cents: 0, micro: 0, runs: 0, tokens: 0 });
  const base = adminRoutes.aiUsage;

  const label = (r: (typeof rows)[number]) =>
    groupBy === "workspace" ? (
      <Link key="l" className="hover:underline" href={withFilters(base, f, { workspaceId: r.key, groupBy: "feature" })}>{r.label}</Link>
    ) : groupBy === "feature" ? (
      aiFeatureLabel(r.key)
    ) : groupBy === "day" ? (
      dayName(r.key)
    ) : (
      <code key="l" className="text-xs">{r.key}</code>
    );

  const rangeFrom = f.from ? new Date(`${f.from}T00:00:00+02:00`) : new Date(Date.now() - 30 * 86_400_000);
  const rangeTo = f.to ? new Date(`${f.to}T23:59:59+02:00`) : new Date();
  const dayPoints: ColumnPoint[] =
    groupBy === "day" && !usage.error
      ? fillBuckets(rows.map((r) => ({ ...r, bucket: r.key })), rangeFrom, rangeTo, "day", (bucket) => ({ bucket, key: bucket, label: bucket, runs: 0, inputTokens: 0, outputTokens: 0, costMicroUsd: 0, costCents: 0, credits: 0 })).map((r) => ({
          key: r.bucket,
          label: dayName(r.bucket),
          value: r.costCents,
          title: dayName(r.bucket),
          valueText: formatRand(r.costCents),
          details: [usd(r.costMicroUsd), `${r.runs.toLocaleString("en-ZA")} runs`],
        }))
      : [];

  const tiles = [
    { l: "Cost", v: formatRand(total.cents), n: usd(total.micro) },
    { l: "Runs", v: total.runs.toLocaleString("en-ZA") },
    { l: "Tokens in and out", v: compactCount(total.tokens), n: "AI help only; marking counts marks" },
    { l: "Daily alert", v: settings.dailyPlatformAlertUsd === null ? "None" : `$${settings.dailyPlatformAlertUsd}`, n: settings.lastAlertOn ? `Last raised ${String(settings.lastAlertOn).slice(0, 10)}` : undefined },
  ];

  return (
    <AdminFrame section="ops" crumbs={[{ label: "AI usage" }]} title="AI usage" description={`AI help and AI marking across Nexa, ${f.from || f.to ? "in the dates chosen" : "over the last 30 days"}. Cost in rand at ${zarRate(settings.usdZarRate)} to the dollar.`}>
      <FilterBar
        searchKey={null}
        selects={[{ key: "groupBy", label: "Group by", emptyLabel: AI_GROUPS.workspace, options: (["feature", "model", "day"] as const).map((g) => ({ value: g, label: AI_GROUPS[g] })) }]}
        dates={[
          { key: "from", label: "From" },
          { key: "to", label: "To" },
        ]}
      />
      <IdFilterChips base={base} f={f} keys={["workspaceId"]} lead="Only AI use in" />

      {usage.error ? (
        <p role="alert" className="text-destructive text-sm">{usage.error}.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tiles.map((t) => (
            <div key={t.l} className="border-border bg-card rounded-lg border p-4">
              <p className="text-muted-foreground text-xs">{t.l}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{t.v}</p>
              {t.n ? <p className="text-muted-foreground mt-0.5 text-xs">{t.n}</p> : null}
            </div>
          ))}
        </div>
      )}

      <PageSection
        title={`By ${AI_GROUPS[groupBy].toLowerCase()}`}
        actions={
          <Button asChild size="sm" variant="outline">
            <a href={moneyExportHref("ai-usage", { groupBy, from, to, workspaceId: f.workspaceId })}>Download CSV</a>
          </Button>
        }
      >
        {dayPoints.length ? <div className="mb-3"><ColumnChart label="AI cost per day" points={dayPoints} /></div> : null}
        <MiniTable
          label={`AI usage by ${AI_GROUPS[groupBy].toLowerCase()}`}
          headers={[AI_GROUPS[groupBy], "Runs", "Tokens in", "Tokens out", "Credits", "Cost", "In dollars"]}
          align={[undefined, "right", "right", "right", "right", "right", "right"]}
          empty="No AI use in this range."
          rows={rows.map((r) => ({
            key: r.key,
            cells: [label(r), r.runs.toLocaleString("en-ZA"), compactCount(r.inputTokens), compactCount(r.outputTokens), r.credits.toLocaleString("en-ZA"), <Rand key="c" cents={r.costCents} />, usd(r.costMicroUsd)],
          }))}
        />
      </PageSection>

      <PageSection title="Top spenders, last 30 days" description="Against each workspace's AI spend cap, where one applies. Set caps on a workspace's Usage and caps tab.">
        <MiniTable
          label="Top AI spenders"
          headers={["Workspace", "Cost", "In dollars", "Cap", "Of the cap"]}
          align={[undefined, "right", "right", "right", "right"]}
          empty="No AI use in the last 30 days."
          rows={top.map((t) => ({
            key: t.workspaceId,
            cells: [
              <Link key="w" className="hover:underline" href={`${adminRoutes.workspace(t.workspaceId)}?tab=usage`}>{t.name}</Link>,
              <Rand key="c" cents={t.costCents} />,
              usd(t.costMicroUsd),
              t.capCents === null ? "No cap" : <Rand key="cap" cents={t.capCents} />,
              t.percentOfCap === null ? "—" : <span key="p" className={t.percentOfCap >= 100 ? "text-destructive" : t.percentOfCap >= 80 ? "font-medium" : ""}>{t.percentOfCap}%</span>,
            ],
          }))}
        />
      </PageSection>

      <PageSection title="Cost settings" actions={perms.pricing ? <EditAiAlertSettings settings={settings} /> : null} description={perms.pricing ? undefined : "Changing these needs the Finance or Super admin role."}>
        <p className="text-sm">
          Rand per dollar: <span className="font-medium tabular-nums">{zarRate(settings.usdZarRate)}</span>. Daily alert: {settings.dailyPlatformAlertUsd === null ? "none" : <span className="font-medium">${settings.dailyPlatformAlertUsd}</span>}.
          {settings.lastAlertOn ? <> Last raised <Day iso={String(settings.lastAlertOn)} ctx={ctx} />.</> : null}
        </p>
      </PageSection>
    </AdminFrame>
  );
}
