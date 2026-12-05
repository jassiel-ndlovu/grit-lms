/**
 * /dashboard/admin/ops/flags/[key]: one feature flag, and whether it is on
 * in each workspace and why (contracts/admin.md 8.11a, adminFlagWorkspaces).
 * Newest workspaces first, paged. An override per workspace needs admin.ops.
 */

import Link from "next/link";
import { notFound } from "next/navigation";

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { Day } from "@/components/admin/money/money-bits";
import { EditRollout, KillSwitch, WorkspaceFlagOverride } from "@/components/admin/ops/flag-actions";
import { FLAG_WHY, flagState } from "@/components/admin/ops/flag-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { PageSection } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { PropertyList, PropertyRow } from "@/components/ui/property-list";
import { adminFlagWorkspaces, adminListFlags } from "@/features/admin/console/usage-queries";

export const metadata = { title: "Feature flag · Nexa admin" };

export default async function FlagPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<RawParams> }) {
  const { key: raw } = await params;
  const key = decodeURIComponent(raw);
  const { ctx, perms } = await requireAdminPage(adminRoutes.flag(key));
  const f = readFilters(await searchParams, { cursor: { kind: "text", max: 200 } });
  const flag = (await adminListFlags()).find((x) => x.key === key);
  if (!flag) notFound();
  const page = await adminFlagWorkspaces({ key, cursor: f.cursor, limit: 50 });
  const st = flagState(flag);
  const base = adminRoutes.flag(key);

  return (
    <AdminFrame
      section="ops"
      type="record"
      crumbs={[{ label: "Feature flags", href: adminRoutes.flags }, { label: key }]}
      eyebrow="Feature flag"
      title={key}
      status={<StatusChip tone={st.tone}>{st.label}</StatusChip>}
      actions={
        perms.ops ? (
          <span className="flex gap-1.5">
            <EditRollout flag={flag} />
            <KillSwitch flag={flag} />
          </span>
        ) : null
      }
    >
      <PageSection title="Flag">
        <PropertyList>
          <PropertyRow label="Rollout">{flag.rolloutBps / 100}% of workspaces</PropertyRow>
          <PropertyRow label="Overrides">{flag.workspaceOverrides}</PropertyRow>
          <PropertyRow label="Note">{flag.note ?? "—"}</PropertyRow>
          <PropertyRow label="Changed"><Day iso={flag.updatedAt} ctx={ctx} time /></PropertyRow>
        </PropertyList>
      </PageSection>

      <PageSection title="By workspace" description="Newest workspaces first.">
        <MiniTable
          label="Workspaces"
          headers={["Workspace", "Has it", "Why", "Override note", ""]}
          empty="No workspaces."
          rows={page.rows.map((w) => ({
            key: w.workspaceId,
            cells: [
              <Link key="w" className="hover:underline" href={adminRoutes.workspace(w.workspaceId)}>{w.name}</Link>,
              w.on ? <StatusChip key="o" tone="success">On</StatusChip> : <StatusChip key="o">Off</StatusChip>,
              FLAG_WHY[w.why] ?? w.why,
              <span key="r" className="text-muted-foreground text-xs">{w.overrideReason ?? "—"}</span>,
              perms.ops ? <WorkspaceFlagOverride key="a" flagKey={key} workspace={{ id: w.workspaceId, name: w.name }} current={{ on: w.on, overridden: w.why === "override" }} /> : null,
            ],
          }))}
        />
        <div className="mt-3 flex gap-3 text-sm">
          {f.cursor ? <Link className="hover:underline" href={withFilters(base, f, { cursor: undefined })}>Newest</Link> : null}
          {page.nextCursor ? <Link className="hover:underline" href={withFilters(base, f, { cursor: page.nextCursor })}>Older</Link> : null}
        </div>
      </PageSection>
    </AdminFrame>
  );
}
