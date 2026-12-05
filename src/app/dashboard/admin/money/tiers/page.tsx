/**
 * /dashboard/admin/money/tiers: plan prices over time (contracts/admin.md
 * 4.6, adminListTiers). Price rows are never edited: a new price is a new
 * row from a future date (New price).
 */

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { AddTierPrice } from "@/components/admin/money/money-actions";
import { Day, Rand } from "@/components/admin/money/money-bits";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { PageSection } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { adminListTiers } from "@/features/admin/console/money-queries";

export const metadata = { title: "Plans and prices · Nexa admin" };

export default async function TiersPage() {
  const { ctx, canOverride } = await requireAdminPage(adminRoutes.tiers);
  const tiers = await adminListTiers();
  const now = Date.now();
  const byKey = new Map<string, typeof tiers>();
  for (const t of tiers) byKey.set(t.key, [...(byKey.get(t.key) ?? []), t]);

  return (
    <AdminFrame section="money" crumbs={[{ label: "Plans and prices" }]} title="Plans and prices" description="Each plan's price and AI marking allowance over time. A price change starts on a future date and never changes an invoice already sent.">
      {byKey.size === 0 ? <p className="text-muted-foreground text-sm">No plans set up.</p> : null}
      {[...byKey.entries()].map(([key, rows]) => {
        const current = rows.find((r) => r.current);
        return (
          <PageSection key={key} title={`${current?.name ?? rows[0].name} (${key})`} description={current ? undefined : "No price is in force today."}
            actions={canOverride && (key === "CORE" || key === "PLUS" || key === "PRO") ? <AddTierPrice tier={{ key, name: (current ?? rows[rows.length - 1]).name, priceCents: (current ?? rows[rows.length - 1]).priceCents, aiMarksPerStudent: (current ?? rows[rows.length - 1]).aiMarksPerStudent }} /> : null}
          >
            <MiniTable
              label={`${key} prices`}
              headers={["From", "To", "Price", "AI marks per learner", "State", "Id"]}
              align={[undefined, undefined, "right", "right"]}
              empty="No prices."
              rows={rows.map((t) => {
                const future = new Date(t.activeFrom).getTime() > now;
                return {
                  key: t.id,
                  muted: !t.current && !future,
                  cells: [
                    <Day key="f" iso={t.activeFrom} ctx={ctx} />,
                    t.activeTo ? <Day key="t" iso={t.activeTo} ctx={ctx} /> : "open",
                    <Rand key="p" cents={t.priceCents} />,
                    t.aiMarksPerStudent.toLocaleString("en-ZA"),
                    t.current ? <StatusChip key="s" tone="success">In force</StatusChip> : future ? <StatusChip key="s" tone="info">Starts later</StatusChip> : <StatusChip key="s">Ended</StatusChip>,
                    <code key="id" className="text-xs">{t.id.slice(0, 10)}…</code>,
                  ],
                };
              })}
            />
          </PageSection>
        );
      })}
    </AdminFrame>
  );
}
