/**
 * /dashboard/admin/privacy/holds: legal holds on accounts and workspaces
 * (contracts/admin.md 8.13, 8.14a, adminListLegalHolds). Holds are placed
 * from an account's or workspace's page; released here (admin.staff).
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { Day, IdFilterChips, PersonLink, WsLink } from "@/components/admin/money/money-bits";
import { ReleaseLegalHold } from "@/components/admin/privacy/privacy-actions";
import { HOLD_FILTERS } from "@/components/admin/privacy/privacy-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { StatusChip } from "@/components/shell/status-chip";
import { adminListLegalHolds } from "@/features/admin/console/privacy-queries";

export const metadata = { title: "Legal holds · Nexa admin" };

const SHOW = [
  { value: undefined, label: "In force" },
  { value: "released", label: "Released" },
  { value: "all", label: "All" },
] as const;

export default async function LegalHoldsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.legalHolds);
  const f = readFilters(await searchParams, HOLD_FILTERS);
  const active = f.show === "all" ? undefined : f.show !== "released";
  const page = await adminListLegalHolds({ active, userId: f.userId, workspaceId: f.workspaceId, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.legalHolds;

  return (
    <AdminFrame
      section="privacy"
      crumbs={[{ label: "Legal holds" }]}
      title="Legal holds"
      description="An account under a hold can't be deleted or merged, and retention rules skip its rows; a workspace under a hold has its rows skipped. Place a hold from the account's or workspace's page."
    >
      <nav aria-label="Which holds" className="flex gap-3 text-sm">
        {SHOW.map((s) => (
          <Link key={s.label} aria-current={f.show === s.value ? "page" : undefined} className="aria-[current=page]:font-semibold hover:underline" href={withFilters(base, f, { show: s.value })}>
            {s.label}
          </Link>
        ))}
      </nav>
      <IdFilterChips base={base} f={f} keys={["userId", "workspaceId"]} lead="Only holds on" />
      <MiniTable
        label="Legal holds"
        headers={["On", "What it's for", "Placed", "State", ""]}
        empty={active === false ? "No released holds." : active ? "No holds in force." : "No holds."}
        rows={page.rows.map((h) => ({
          key: h.id,
          cells: [
            h.user ? <PersonLink key="o" person={h.user} tab="profile" /> : h.workspace ? <WsLink key="o" ws={h.workspace} /> : "—",
            <span key="r" className="line-clamp-3 max-w-md text-xs">{h.reason}</span>,
            <span key="p" className="flex flex-col text-xs">
              <Day iso={h.createdAt} ctx={ctx} />
              <span className="text-muted-foreground">by {h.createdBy?.name ?? "—"}</span>
            </span>,
            h.active ? (
              <StatusChip key="s" tone="danger">In force</StatusChip>
            ) : (
              <span key="s" className="flex flex-col text-xs">
                <StatusChip>Released</StatusChip>
                <span className="text-muted-foreground">
                  <Day iso={h.releasedAt} ctx={ctx} /> by {h.releasedBy?.name ?? "—"}
                  {h.releaseReason ? `: ${h.releaseReason}` : ""}
                </span>
              </span>
            ),
            h.active && perms.staff ? (
              <ReleaseLegalHold key="x" hold={{ id: h.id, on: h.user?.name ?? h.workspace?.name ?? "this record", confirmToken: h.user ? h.user.email : h.workspace?.slug ?? "" }} />
            ) : null,
          ],
        }))}
      />
      {page.nextCursor ? (
        <p className="text-sm">
          <Link className="hover:underline" href={withFilters(base, f, { cursor: page.nextCursor })}>Older</Link>
        </p>
      ) : null}
    </AdminFrame>
  );
}
