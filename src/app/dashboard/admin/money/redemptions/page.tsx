/**
 * /dashboard/admin/money/redemptions: who used which discount code and
 * how much it took off (contracts/admin.md 4.1, adminListRedemptions).
 * `?discountCodeId=` shows one code's redemptions with its terms, which is
 * the code's detail view. CSV kind `redemptions`.
 */

import { notFound } from "next/navigation";

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { Chip, Day, EmptyNote, IdFilterChips, PersonLink, Rand, WsLink } from "@/components/admin/money/money-bits";
import { DISCOUNT_SCOPE, REDEMPTION_FILTERS, moneyExportHref } from "@/components/admin/money/money-labels";
import { CopyId } from "@/components/admin/raw";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { PageSection } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { PropertyList, PropertyRow } from "@/components/ui/property-list";
import { adminGetDiscountCode, adminListRedemptions } from "@/features/admin/console/money-queries";
import { formatRand } from "@/features/courses/lib/billing-ui";

export const metadata = { title: "Redemptions · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Redeemed" },
  { header: "Code" },
  { header: "Workspace" },
  { header: "Payer", hideBelow: "md" },
  { header: "Learner", hideBelow: "lg" },
  { header: "Periods used", align: "right", hideBelow: "md" },
  { header: "Taken off", align: "right" },
  { header: "Used up", hideBelow: "lg" },
];

type Code = Awaited<ReturnType<typeof adminGetDiscountCode>>["code"];

function offLabel(c: Code) {
  return c.kind === "PERCENT" || c.percentBps != null ? `${((c.percentBps ?? 0) / 100).toLocaleString("en-ZA")}% off` : `${formatRand(c.amountCents ?? 0)} off`;
}

export default async function RedemptionsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx } = await requireAdminPage(adminRoutes.redemptions);
  const f = readFilters(await searchParams, REDEMPTION_FILTERS);
  const base = adminRoutes.redemptions;

  let code: Code | null = null;
  let page: Awaited<ReturnType<typeof adminListRedemptions>>;
  if (f.discountCodeId) {
    try {
      const got = await adminGetDiscountCode({ id: f.discountCodeId, cursor: f.cursor, limit: 50 });
      code = got.code;
      page = f.workspaceId ? await adminListRedemptions({ discountCodeId: f.discountCodeId, workspaceId: f.workspaceId, cursor: f.cursor, limit: 50 }) : got.redemptions;
    } catch {
      notFound();
    }
  } else {
    page = await adminListRedemptions({ workspaceId: f.workspaceId, cursor: f.cursor, limit: 50 });
  }

  const rows: AdminRow[] = page.rows.map((r) => ({
    id: r.id,
    href: withFilters(base, {}, { discountCodeId: r.discountCodeId }),
    tone: r.exhaustedAt ? "muted" : undefined,
    cells: [
      <Day key="d" iso={r.redeemedAt} ctx={ctx} time />,
      <span key="c" className="font-mono text-xs">{r.code}</span>,
      <WsLink key="w" ws={r.workspaceId ? { id: r.workspaceId, name: r.workspaceName ?? "" } : null} tab="billing" />,
      <PersonLink key="p" person={r.payerUserId ? { id: r.payerUserId, name: "" } : null} />,
      <PersonLink key="l" person={r.learnerId ? { id: r.learnerId, name: "" } : null} tab="profile" />,
      <span key="n" className="tabular-nums">{r.periodsApplied}</span>,
      <Rand key="o" cents={r.discountedCents} />,
      <Day key="x" iso={r.exhaustedAt} ctx={ctx} />,
    ],
    csv: [r.redeemedAt, r.code, r.discountCodeId, r.workspaceId, r.workspaceName, r.payerUserId, r.learnerId, r.periodsApplied, r.discountedCents, r.exhaustedAt, r.id],
  }));

  return (
    <AdminFrame
      section="money"
      crumbs={code ? [{ label: "Redemptions", href: base }, { label: code.code }] : [{ label: "Redemptions" }]}
      title={code ? <span className="font-mono">{code.code}</span> : "Redemptions"}
      status={code ? <StatusChip tone={code.active ? "success" : "neutral"}>{code.active ? "On" : "Off"}</StatusChip> : undefined}
      description={code ? code.description || offLabel(code) : "Who used which discount code, and how much it took off their invoices. Make, change and turn off codes on Discount codes."}
    >
      {code ? (
        <PageSection title="Terms">
          <PropertyList>
            <PropertyRow label="Discount">{offLabel(code)}</PropertyRow>
            <PropertyRow label="Applies to"><Chip table={DISCOUNT_SCOPE} value={code.scope} />{code.scopeTierKey ? ` · ${code.scopeTierKey}` : ""}{code.scopeServiceKey ? ` · ${code.scopeServiceKey}` : ""}</PropertyRow>
            <PropertyRow label="Runs">
              <Day iso={code.startsAt} ctx={ctx} /> to {code.endsAt ? <Day iso={code.endsAt} ctx={ctx} /> : "no end"}
            </PropertyRow>
            <PropertyRow label="Used">{code.redemptionCount.toLocaleString("en-ZA")}{code.maxRedemptions ? ` of ${code.maxRedemptions.toLocaleString("en-ZA")}` : ""}</PropertyRow>
            <PropertyRow label="Per workspace">{code.maxPerWorkspace ?? "no limit"}</PropertyRow>
            <PropertyRow label="Lasts">{code.durationPeriods ? `${code.durationPeriods} billing periods` : "every period"}</PropertyRow>
            <PropertyRow label="Only for">{code.workspaceIds.length ? `${code.workspaceIds.length} workspaces` : code.issuerWorkspaceId ? "one workspace's parents" : "anyone"}</PropertyRow>
            <PropertyRow label="Id"><CopyId id={code.id} label="code id" /></PropertyRow>
          </PropertyList>
        </PageSection>
      ) : null}
      <IdFilterChips base={base} f={f} keys={code ? ["workspaceId"] : ["discountCodeId", "workspaceId"]} lead="Only redemptions with" />
      <AdminTable
        label="Redemptions"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["redeemedAt", "code", "discountCodeId", "workspaceId", "workspace", "payerId", "learnerId", "periodsApplied", "discountedCents", "exhaustedAt", "id"]}
        csvName="redemptions"
        exportHref={moneyExportHref("redemptions", f)}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>{code ? "Nobody has used this code yet." : "No redemptions match these filters."}</EmptyNote>}
      />
    </AdminFrame>
  );
}
