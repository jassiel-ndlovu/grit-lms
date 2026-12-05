/**
 * /dashboard/admin/privacy: data requests, a copy of someone's data or
 * the deletion of their account (contracts/admin.md 8.12, 8.14a). Open
 * requests by due date; CSV `data-requests`. Running one needs
 * admin.delete.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { FilterBar } from "@/components/admin/filter-bar";
import { MiniTable } from "@/components/admin/mini-table";
import { Day, IdFilterChips, PersonLink } from "@/components/admin/money/money-bits";
import { moneyExportHref } from "@/components/admin/money/money-labels";
import { AssignDataRequest, CreateDataRequest, RefuseDataRequest, RunDataRequest, VerifyDataRequest } from "@/components/admin/privacy/privacy-actions";
import { DR_FILTERS, DR_KIND, DR_STATUS, DR_STATUSES, DR_VIA, completionWords, daysLeftWords, drNextSteps, isOpenDr } from "@/components/admin/privacy/privacy-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { StatusChip } from "@/components/shell/status-chip";
import { Button } from "@/components/ui/button";
import { adminListDataRequests } from "@/features/admin/console/privacy-queries";
import { adminListStaff } from "@/features/admin/console/staff-queries";

export const metadata = { title: "Data requests · Nexa admin" };

export default async function DataRequestsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.dataRequests);
  const f = readFilters(await searchParams, DR_FILTERS);
  const [page, staffRows] = await Promise.all([
    adminListDataRequests({ status: f.status as (typeof DR_STATUSES)[number] | undefined, kind: f.kind as "EXPORT" | "DELETION" | undefined, overdue: f.overdue === "yes" || undefined, userId: f.userId, assignedToId: f.assignedToId, cursor: f.cursor, limit: 50 }),
    adminListStaff(),
  ]);
  const staff = staffRows.map((s) => ({ id: s.id, name: s.name }));
  const base = adminRoutes.dataRequests;
  const can = perms.delete;

  return (
    <AdminFrame
      section="privacy"
      crumbs={[{ label: "Data requests" }]}
      title="Data requests"
      description="People asking for a copy of their data or for their account to be deleted. The law gives 30 days. Requests made in the app are verified by signing in; ones by email or support need you to check who asked first."
      actions={can ? <CreateDataRequest /> : undefined}
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FilterBar
          searchKey={null}
          selects={[
            { key: "status", label: "Status", options: DR_STATUSES.filter((s) => s !== "VERIFYING").map((s) => ({ value: s, label: DR_STATUS[s].label })) },
            { key: "kind", label: "Asked for", options: (["EXPORT", "DELETION"] as const).map((k) => ({ value: k, label: DR_KIND[k] })) },
            { key: "overdue", label: "Late", options: [{ value: "yes", label: "Late only" }] },
          ]}
        />
        <Button asChild size="sm" variant="outline">
          <a href={moneyExportHref("data-requests", { status: f.status, kind: f.kind, overdue: f.overdue === "yes" ? "true" : undefined, userId: f.userId, assignedToId: f.assignedToId })}>Download CSV</a>
        </Button>
      </div>
      <IdFilterChips base={base} f={f} keys={["userId", "assignedToId"]} lead="Only requests" />
      {!can ? <p className="text-muted-foreground text-sm">Acting on requests needs the delete permission.</p> : null}
      <MiniTable
        label="Data requests"
        headers={["Received", "Person", "Asked for", "Status", "Due", "Assigned", "Notes", ""]}
        empty="No requests match."
        rows={page.rows.map((r) => {
          const who = r.user?.name ?? "Deleted account";
          const due = daysLeftWords(r.daysLeft);
          const steps = drNextSteps(r);
          const done = completionWords(r.completion);
          return {
            key: r.id,
            cells: [
              <span key="r" className="flex flex-col text-xs">
                <Day iso={r.receivedAt} ctx={ctx} />
                <span className="text-muted-foreground">{DR_VIA[r.via]}</span>
              </span>,
              r.user ? (
                <span key="p" className="flex flex-col">
                  <PersonLink person={r.user} tab="profile" />
                  <Link className="text-muted-foreground text-xs hover:underline" href={withFilters(base, f, { userId: r.user.id })}>Only theirs</Link>
                </span>
              ) : (
                <span key="p" className="text-muted-foreground">Deleted account</span>
              ),
              <span key="k" className="flex flex-col items-start gap-1">
                {DR_KIND[r.kind]}
                {r.onLegalHold ? <StatusChip tone="danger">Legal hold</StatusChip> : null}
              </span>,
              <StatusChip key="s" tone={DR_STATUS[r.status].tone}>{DR_STATUS[r.status].label}</StatusChip>,
              isOpenDr(r.status) ? (
                <span key="d" className="flex flex-col text-xs">
                  <StatusChip tone={due.tone}>{due.text}</StatusChip>
                  <Day iso={r.dueAt} ctx={ctx} />
                </span>
              ) : (
                <span key="d" className="text-muted-foreground text-xs">Closed <Day iso={r.completedAt} ctx={ctx} /></span>
              ),
              r.assignedTo?.name ?? <span key="a" className="text-muted-foreground">Nobody</span>,
              <span key="n" className="flex max-w-xs flex-col text-xs">
                {r.verifiedHow ? <span>Verified: {r.verifiedHow}{r.verifiedBy ? `, by ${r.verifiedBy.name}` : ""}</span> : null}
                {done ? <span>{done}</span> : null}
                {r.refusedReason ? <span>Refused: {r.refusedReason}</span> : null}
              </span>,
              can && steps.length ? (
                <span key="x" className="flex flex-wrap gap-2">
                  {steps.includes("verify") ? <VerifyDataRequest request={{ id: r.id, who }} /> : null}
                  {steps.includes("run") && r.user ? <RunDataRequest request={{ id: r.id, kind: r.kind, who, confirmToken: r.user.email, onLegalHold: r.onLegalHold }} /> : null}
                  <AssignDataRequest request={{ id: r.id, assignedToId: r.assignedTo?.id ?? null }} staff={staff} />
                  <RefuseDataRequest request={{ id: r.id, who }} />
                </span>
              ) : null,
            ],
          };
        })}
      />
      {page.nextCursor ? (
        <p className="text-sm">
          <Link className="hover:underline" href={withFilters(base, f, { cursor: page.nextCursor })}>Older</Link>
        </p>
      ) : null}
    </AdminFrame>
  );
}
