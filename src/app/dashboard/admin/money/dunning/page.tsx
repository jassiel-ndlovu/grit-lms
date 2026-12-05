/**
 * /dashboard/admin/money/dunning: open and past-due platform invoices in
 * the reminder sequence, oldest due first (contracts/admin.md 4.7,
 * adminDunningQueue). CSV kind `dunning`.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { Chip, Day, EmptyNote, Rand, WsLink } from "@/components/admin/money/money-bits";
import { DUNNING_FILTERS, DUNNING_STAGE, daysPastDue, moneyExportHref, optionsOf } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { stateLabel, stateTone } from "@/components/admin/workspaces/workspace-labels";
import { StatusChip } from "@/components/shell/status-chip";
import { adminDunningQueue } from "@/features/admin/console/money-queries";

export const metadata = { title: "Dunning · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Invoice" },
  { header: "Workspace" },
  { header: "Stage" },
  { header: "Owing", align: "right" },
  { header: "Due" },
  { header: "Days late", align: "right" },
  { header: "Card tries", align: "right", hideBelow: "md" },
  { header: "Next step", hideBelow: "md" },
  { header: "Workspace billing", hideBelow: "lg" },
];

export default async function DunningPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx } = await requireAdminPage(adminRoutes.dunning);
  const f = readFilters(await searchParams, DUNNING_FILTERS);
  const page = await adminDunningQueue({ stage: f.stage as never, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.dunning;
  const now = Date.now();
  const stages = optionsOf(DUNNING_STAGE).filter((o) => o.value !== "NONE");

  const rows: AdminRow[] = page.rows.map((r) => {
    const late = Math.max(0, daysPastDue(r.dueAt, now));
    return {
      id: r.id,
      href: adminRoutes.invoice(r.id),
      tone: r.dunningStage === "LOCKED" ? "danger" : undefined,
      cells: [
        <Link key="n" className="font-mono text-xs hover:underline" href={adminRoutes.invoice(r.id)}>{r.number}</Link>,
        <WsLink key="w" ws={r.workspace} tab="billing" />,
        <Chip key="s" table={DUNNING_STAGE} value={r.dunningStage} />,
        <Rand key="o" cents={r.balanceCents} />,
        <Day key="d" iso={r.dueAt} ctx={ctx} />,
        <span key="l" className="tabular-nums">{late}</span>,
        <span key="a" className="tabular-nums">{r.attemptCount}</span>,
        <Day key="x" iso={r.nextStepAt} ctx={ctx} time />,
        <StatusChip key="b" tone={stateTone(r.workspaceBillingState)}>{stateLabel(r.workspaceBillingState)}</StatusChip>,
      ],
      csv: [r.number, r.workspace.id, r.workspace.name, r.dunningStage, r.balanceCents, r.dueAt, late, r.attemptCount, r.nextStepAt, r.workspaceBillingState, r.id],
    };
  });

  return (
    <AdminFrame
      section="money"
      crumbs={[{ label: "Dunning" }]}
      title="Dunning"
      description="Unpaid platform invoices in the reminder sequence: a reminder on day 0, 3 and 7, then the workspace is locked to read-only. Oldest due first."
    >
      <FilterBar searchKey={null} selects={[{ key: "stage", label: "Stage", options: stages }]} />
      <AdminTable
        label="Dunning"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["number", "workspaceId", "workspace", "stage", "owingCents", "dueAt", "daysLate", "cardTries", "nextStepAt", "workspaceBilling", "id"]}
        csvName="dunning"
        exportHref={moneyExportHref("dunning", f)}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>Nothing is in dunning{f.stage ? " at this stage" : ""}.</EmptyNote>}
      />
    </AdminFrame>
  );
}
