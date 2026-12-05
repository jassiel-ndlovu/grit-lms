/**
 * /dashboard/admin/safety/blocked: addresses refused on sign-in and
 * sign-up (contracts/admin.md 8.10a, adminListBlockedIps). Live blocks
 * first; "show=all" adds lifted and expired ones from the last 90 days.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { Day } from "@/components/admin/money/money-bits";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { BlockIp, UnblockIp } from "@/components/admin/safety/safety-actions";
import { BLOCKED_FILTERS } from "@/components/admin/safety/safety-labels";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { StatusChip } from "@/components/shell/status-chip";
import { adminListBlockedIps } from "@/features/admin/console/safety-queries";

export const metadata = { title: "Blocked addresses · Nexa admin" };

export default async function BlockedIpsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.blockedIps);
  const f = readFilters(await searchParams, BLOCKED_FILTERS);
  const all = f.show === "all";
  const rows = await adminListBlockedIps({ all });
  const base = adminRoutes.blockedIps;

  return (
    <AdminFrame
      section="safety"
      crumbs={[{ label: "Blocked addresses" }]}
      title="Blocked addresses"
      description="Sign-in and sign-up from these are refused with “Too many attempts. Try again later.” Find busy addresses on Sign-ins."
      actions={perms.ops ? <BlockIp /> : undefined}
    >
      <nav aria-label="Which blocks" className="flex gap-3 text-sm">
        <Link aria-current={!all ? "page" : undefined} className="aria-[current=page]:font-semibold hover:underline" href={withFilters(base, f, { show: undefined })}>In force</Link>
        <Link aria-current={all ? "page" : undefined} className="aria-[current=page]:font-semibold hover:underline" href={withFilters(base, f, { show: "all" })}>All, last 90 days</Link>
      </nav>
      <MiniTable
        label="Blocked addresses"
        headers={["Address or range", "State", "Why", "Blocked by", "Since", "Until", ""]}
        empty={all ? "No blocks in the last 90 days." : "Nothing is blocked."}
        rows={rows.map((b) => ({
          key: b.id,
          cells: [
            <Link key="c" className="hover:underline" href={withFilters(adminRoutes.safety, {}, { ip: b.cidr.includes("/") ? undefined : b.cidr })}><code className="text-xs">{b.cidr}</code></Link>,
            b.active ? <StatusChip key="s" tone="danger">Blocked</StatusChip> : <StatusChip key="s">{b.removedAt ? "Lifted" : "Expired"}</StatusChip>,
            <span key="r" className="line-clamp-2 text-xs">{b.reason}</span>,
            b.createdBy ? <Link key="by" className="hover:underline" href={adminRoutes.account(b.createdBy.id)}>{b.createdBy.name}</Link> : "—",
            <Day key="a" iso={b.createdAt} ctx={ctx} time />,
            b.removedAt ? <span key="u" className="text-muted-foreground text-xs">Lifted <Day iso={b.removedAt} ctx={ctx} time /></span> : b.expiresAt ? <Day key="u" iso={b.expiresAt} ctx={ctx} time /> : "Until lifted",
            b.active && perms.ops ? <UnblockIp key="x" block={{ id: b.id, cidr: b.cidr }} /> : null,
          ],
        }))}
      />
    </AdminFrame>
  );
}
