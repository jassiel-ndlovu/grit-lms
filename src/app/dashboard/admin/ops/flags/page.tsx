/**
 * /dashboard/admin/ops/flags: feature flags (contracts/admin.md 8.11a,
 * adminListFlags). Every service and add-on in the catalogue, with whether
 * it is on, its rollout and how many workspaces override it. Switching off
 * and rollout need admin.ops; there is no typed confirmation so a kill is
 * quick.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { Day } from "@/components/admin/money/money-bits";
import { EditRollout, KillSwitch } from "@/components/admin/ops/flag-actions";
import { flagState } from "@/components/admin/ops/flag-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { StatusChip } from "@/components/shell/status-chip";
import { adminListFlags } from "@/features/admin/console/usage-queries";
import { ADDONS, SERVICES } from "@/features/billing/catalogue";

export const metadata = { title: "Feature flags · Nexa admin" };

const nameOf = (key: string) => (SERVICES as Record<string, { name: string }>)[key]?.name ?? (ADDONS as Record<string, { name: string }>)[key]?.name ?? null;

export default async function FlagsPage() {
  const { ctx, perms } = await requireAdminPage(adminRoutes.flags);
  const flags = await adminListFlags();
  const off = flags.filter((f) => f.killed).length;

  return (
    <AdminFrame
      section="ops"
      crumbs={[{ label: "Feature flags" }]}
      title="Feature flags"
      description={`Whether each service and add-on is on, for everyone or a share of workspaces. A service with no flag yet is on everywhere.${off ? ` ${off} switched off everywhere.` : ""}${perms.ops ? "" : " Changing flags needs the Engineering or Super admin role."}`}
    >
      <MiniTable
        label="Feature flags"
        headers={["Feature", "State", "Overrides", "Catalogue", "Note", "Changed", ""]}
        align={[undefined, undefined, "right"]}
        empty="No features in the catalogue."
        rows={flags.map((f) => {
          const st = flagState(f);
          return {
            key: f.key,
            cells: [
              <Link key="k" className="flex flex-col hover:underline" href={adminRoutes.flag(f.key)}>
                <span>{nameOf(f.key) ?? f.key}</span>
                <code className="text-muted-foreground text-xs">{f.key}</code>
              </Link>,
              <StatusChip key="s" tone={st.tone}>{st.label}</StatusChip>,
              f.workspaceOverrides,
              f.catalogueStatus ? f.catalogueStatus.toLowerCase().replace(/_/g, " ") : "—",
              <span key="n" className="text-muted-foreground line-clamp-2 text-xs">{f.note ?? "—"}</span>,
              <Day key="u" iso={f.updatedAt} ctx={ctx} />,
              perms.ops ? (
                <span key="a" className="flex justify-end gap-1.5">
                  <EditRollout flag={f} />
                  <KillSwitch flag={f} />
                </span>
              ) : null,
            ],
          };
        })}
      />
    </AdminFrame>
  );
}
