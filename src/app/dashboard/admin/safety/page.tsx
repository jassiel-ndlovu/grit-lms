/**
 * /dashboard/admin/safety: sign-ins (contracts/admin.md 8.10a). Sign-ups
 * and failed sign-ins per hour (adminSignupVelocity), the busiest
 * addresses with a block button, and every sign-in event
 * (adminAuthEvents, CSV `auth-events`).
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { FilterBar } from "@/components/admin/filter-bar";
import { MiniTable } from "@/components/admin/mini-table";
import { ColumnChart, type ColumnPoint } from "@/components/admin/money/column-chart";
import { Day, IdFilterChips } from "@/components/admin/money/money-bits";
import { moneyExportHref } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { BlockIp } from "@/components/admin/safety/safety-actions";
import { AUTH_KIND, AUTH_KINDS, SIGNIN_FILTERS, VELOCITY_HOURS, agentWords } from "@/components/admin/safety/safety-labels";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { PageSection } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { Button } from "@/components/ui/button";
import { adminAuthEvents, adminSignupVelocity } from "@/features/admin/console/safety-queries";

export const metadata = { title: "Sign-ins · Nexa admin" };

const hourName = (iso: string, long: boolean) =>
  new Intl.DateTimeFormat("en-ZA", { ...(long ? { day: "numeric", month: "short" } : {}), hour: "2-digit", minute: "2-digit", timeZone: "Africa/Johannesburg" }).format(new Date(iso));

export default async function SignInsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.safety);
  const f = readFilters(await searchParams, SIGNIN_FILTERS);
  const hours = Number(f.hours ?? "48");
  const from = f.from ? `${f.from}T00:00:00+02:00` : undefined;
  const to = f.to ? `${f.to}T23:59:59+02:00` : undefined;
  const [velocity, events] = await Promise.all([
    adminSignupVelocity({ hours }),
    adminAuthEvents({ kind: f.kind, ip: f.ip, userId: f.userId, from, to, cursor: f.cursor, limit: 50 }).then(
      (page) => ({ page, error: null as string | null }),
      (e: Error) => ({ page: { rows: [], nextCursor: null as string | null }, error: e.message }),
    ),
  ]);
  const base = adminRoutes.safety;
  const totals = velocity.perHour.reduce((t, h) => ({ up: t.up + h.signUps, failed: t.failed + h.failedSignIns }), { up: 0, failed: 0 });
  const long = hours > 24;
  const points = (pick: "signUps" | "failedSignIns", noun: string): ColumnPoint[] =>
    velocity.perHour.map((h) => ({
      key: h.hour,
      label: hourName(h.hour, long),
      value: h[pick],
      title: hourName(h.hour, true),
      valueText: `${h[pick].toLocaleString("en-ZA")} ${noun}`,
    }));
  const period = VELOCITY_HOURS.find((v) => v.value === String(hours))?.label.toLowerCase() ?? `last ${hours} hours`;

  return (
    <AdminFrame section="safety" crumbs={[{ label: "Sign-ins" }]} title="Sign-ins" description="Sign-ups and failed sign-ins across Nexa, the addresses they come from, and every sign-in event. Addresses are kept for 30 days.">
      <PageSection
        title={`Per hour, ${period}`}
        description={`${totals.up.toLocaleString("en-ZA")} sign-ups and ${totals.failed.toLocaleString("en-ZA")} failed sign-ins. A sudden climb in either is worth a look at the addresses below.`}
        actions={
          <nav aria-label="Period" className="flex gap-3 text-sm">
            {VELOCITY_HOURS.map((v) => (
              <Link key={v.value} aria-current={String(hours) === v.value ? "page" : undefined} className="aria-[current=page]:font-semibold hover:underline" href={withFilters(base, f, { hours: v.value === "48" ? undefined : v.value })}>
                {v.label}
              </Link>
            ))}
          </nav>
        }
      >
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <p className="mb-1 text-sm font-medium">Sign-ups</p>
            <ColumnChart label="Sign-ups per hour" points={points("signUps", "sign-ups")} unit="count" />
          </div>
          <div>
            <p className="mb-1 text-sm font-medium">Failed sign-ins</p>
            <ColumnChart label="Failed sign-ins per hour" points={points("failedSignIns", "failed sign-ins")} unit="count" />
          </div>
        </div>
      </PageSection>

      <PageSection title="Busiest addresses" description={`The 20 addresses with the most sign-ups and failed sign-ins, ${period}.`} actions={<Link className="text-sm hover:underline" href={adminRoutes.blockedIps}>Blocked addresses</Link>}>
        <MiniTable
          label="Busiest addresses"
          headers={["Address", "Sign-ups", "Failed sign-ins", "", ""]}
          align={[undefined, "right", "right"]}
          empty="No sign-ups or failed sign-ins in this period."
          rows={velocity.topIps.map((ip) => ({
            key: ip.ip,
            cells: [
              <Link key="a" className="hover:underline" href={withFilters(base, f, { ip: ip.ip })}><code className="text-xs">{ip.ip}</code></Link>,
              ip.signUps.toLocaleString("en-ZA"),
              ip.failedSignIns.toLocaleString("en-ZA"),
              ip.blocked ? <StatusChip key="b" tone="danger">Blocked</StatusChip> : null,
              !ip.blocked && perms.ops ? <BlockIp key="x" ip={ip.ip} label="Block" /> : null,
            ],
          }))}
        />
      </PageSection>

      <PageSection
        title="Events"
        description="Newest first. What someone typed to sign in is never stored, only whether it worked."
        actions={
          <Button asChild size="sm" variant="outline">
            <a href={moneyExportHref("auth-events", { kind: f.kind, ip: f.ip, userId: f.userId, from, to })}>Download CSV</a>
          </Button>
        }
      >
        <FilterBar
          searchKey="ip"
          searchLabel="An exact address"
          selects={[{ key: "kind", label: "Event", options: AUTH_KINDS.map((k) => ({ value: k, label: AUTH_KIND[k].label })) }]}
          dates={[
            { key: "from", label: "From" },
            { key: "to", label: "To" },
          ]}
        />
        <IdFilterChips base={base} f={f} keys={["userId"]} lead="Only events for" />
        {events.error ? (
          <p role="alert" className="text-destructive text-sm">{events.error}.</p>
        ) : (
          <MiniTable
            label="Sign-in events"
            headers={["When", "Event", "Account", "Address", "Browser"]}
            empty="No events match."
            rows={events.page.rows.map((e) => ({
              key: e.id,
              cells: [
                <Day key="d" iso={e.at} ctx={ctx} time />,
                <StatusChip key="k" tone={AUTH_KIND[e.kind].tone}>{AUTH_KIND[e.kind].label}</StatusChip>,
                e.user ? (
                  <span key="u" className="flex flex-col">
                    <Link className="hover:underline" href={adminRoutes.account(e.user.id)}>{e.user.name}</Link>
                    <Link className="text-muted-foreground text-xs hover:underline" href={withFilters(base, f, { userId: e.user.id })}>Only theirs</Link>
                  </span>
                ) : (
                  <span key="u" className="text-muted-foreground">No account</span>
                ),
                e.ip ? <Link key="ip" className="hover:underline" href={withFilters(base, f, { ip: e.ip })}><code className="text-xs">{e.ip}</code></Link> : <span key="ip" className="text-muted-foreground">Cleared</span>,
                <span key="ua" className="text-muted-foreground text-xs" title={e.userAgent ?? undefined}>{agentWords(e.userAgent)}</span>,
              ],
            }))}
          />
        )}
        {events.page.nextCursor ? (
          <p className="text-sm">
            <Link className="hover:underline" href={withFilters(base, f, { cursor: events.page.nextCursor })}>Older</Link>
          </p>
        ) : null}
      </PageSection>
    </AdminFrame>
  );
}
