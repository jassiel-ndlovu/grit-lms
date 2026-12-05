/**
 * /dashboard/admin/money/payouts: workspaces' payout accounts
 * (contracts/admin.md 4.5, adminListPayoutAccounts): status, any hold,
 * open recoveries and what was collected in the last 30 days, with Hold
 * and Release. CSV kind `payouts`.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { PayoutHoldAction } from "@/components/admin/money/money-actions";
import { Chip, Day, EmptyNote, IdFilterChips, Rand, WsLink } from "@/components/admin/money/money-bits";
import { PAYOUT_FILTERS, PAYOUT_STATUS, moneyExportHref, optionsOf, yesNo } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { Badge } from "@/components/ui/badge";
import { adminListPayoutAccounts } from "@/features/admin/console/money-queries";
import { formatDate } from "@/lib/datetime";

export const metadata = { title: "Payouts · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Workspace" },
  { header: "Business" },
  { header: "Bank", hideBelow: "md" },
  { header: "Status" },
  { header: "Hold" },
  { header: "Open recoveries", align: "right" },
  { header: "Collected, 30 days", align: "right" },
  { header: "Verified", hideBelow: "lg" },
  { header: "" },
];

export default async function PayoutsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.payouts);
  const f = readFilters(await searchParams, PAYOUT_FILTERS);
  const page = await adminListPayoutAccounts({ status: f.status as never, held: yesNo(f.held), workspaceId: f.workspaceId, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.payouts;

  const rows: AdminRow[] = page.rows.map((a) => ({
    id: a.id,
    href: adminRoutes.workspace(a.workspace.id, "payouts"),
    tone: a.status === "DISABLED" ? "muted" : a.hold ? "danger" : undefined,
    cells: [
      <WsLink key="w" ws={a.workspace} tab="payouts" />,
      a.businessName,
      <span key="b" className="text-xs whitespace-nowrap">{a.bankName} ••{a.accountNumberLast4}</span>,
      <Chip key="s" table={PAYOUT_STATUS} value={a.status} />,
      a.hold ? (
        <Badge key="h" variant="destructive" title={a.hold.reason}>
          Held{a.hold.until ? ` to ${formatDate(a.hold.until, ctx)}` : ""}
        </Badge>
      ) : (
        "—"
      ),
      a.openRecoveriesCents ? (
        <Link key="r" className="hover:underline" href={adminRoutes.recoveries}>
          <Rand cents={a.openRecoveriesCents} />
        </Link>
      ) : (
        <Rand key="r" cents={0} dash />
      ),
      <Link key="c" className="hover:underline" href={`${adminRoutes.fees}?payoutAccountId=${a.id}`}>
        <Rand cents={a.collected30dCents} />
      </Link>,
      <Day key="v" iso={a.verifiedAt} ctx={ctx} />,
      perms.money ? <PayoutHoldAction key="act" account={{ id: a.id, businessName: a.businessName, hold: a.hold }} /> : null,
    ],
    csv: [a.workspace.id, a.workspace.name, a.businessName, a.bankName, a.accountNumberLast4, a.status, a.hold ? "yes" : "no", a.hold?.reason ?? null, a.hold?.until ?? null, a.openRecoveriesCents, a.collected30dCents, a.verifiedAt, a.id],
  }));

  return (
    <AdminFrame section="money" crumbs={[{ label: "Payouts" }]} title="Payouts" description="Where each workspace's parent fees are paid. A held account collects as usual, but nothing is paid out to it until the hold ends.">
      <FilterBar
        searchKey={null}
        selects={[
          { key: "status", label: "Status", options: optionsOf(PAYOUT_STATUS) },
          {
            key: "held",
            label: "Hold",
            options: [
              { value: "yes", label: "Held" },
              { value: "no", label: "Not held" },
            ],
          },
        ]}
      />
      <IdFilterChips base={base} f={f} keys={["workspaceId"]} lead="Only accounts with" />
      <AdminTable
        label="Payout accounts"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["workspaceId", "workspace", "business", "bank", "accountLast4", "status", "held", "holdReason", "holdUntil", "openRecoveriesCents", "collected30dCents", "verifiedAt", "id"]}
        csvName="payouts"
        exportHref={moneyExportHref("payouts", f)}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>No payout accounts match these filters.</EmptyNote>}
      />
    </AdminFrame>
  );
}
