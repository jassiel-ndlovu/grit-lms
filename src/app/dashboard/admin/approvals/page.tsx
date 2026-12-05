/**
 * /dashboard/admin/approvals: the two-person requests inbox
 * (contracts/admin.md 8.1, adminListApprovals). Deleting an account now,
 * moving workspace ownership and large refunds wait here until a second
 * admin approves (and so runs) or rejects them. The requester can withdraw
 * their own. Waiting requests show first.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { FilterBar } from "@/components/admin/filter-bar";
import { Chip, Day, EmptyNote } from "@/components/admin/money/money-bits";
import { optionsOf } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { ApproveRequest, RejectRequest, WithdrawRequest } from "@/components/admin/team/team-actions";
import { APPROVAL_FILTERS, APPROVAL_STATUS, approvalActionLabel, toActionPreview } from "@/components/admin/team/team-labels";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { changeSide } from "@/components/admin/dialog-rules";
import { adminListApprovals, type ApprovalRow } from "@/features/admin/console/staff-queries";

export const metadata = { title: "Approvals · Nexa admin" };

function targetHref(r: ApprovalRow): string | null {
  if (!r.targetId) return null;
  if (r.targetType === "User") return adminRoutes.account(r.targetId);
  if (r.targetType === "Workspace") return adminRoutes.workspace(r.targetId);
  if (r.targetType === "Payment") return adminRoutes.payment(r.targetId);
  if (r.targetType === "FeeInvoice") return adminRoutes.fee(r.targetId);
  return r.workspaceId ? adminRoutes.workspace(r.workspaceId) : null;
}

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.approvals);
  const f = readFilters(await searchParams, APPROVAL_FILTERS);
  const status = f.status ?? "PENDING";
  const page = await adminListApprovals({ status: status === "ALL" ? undefined : (status as never), mine: f.mine === "yes" ? true : undefined, cursor: f.cursor, limit: 25 });
  const base = adminRoutes.approvals;

  return (
    <AdminFrame
      section="team"
      crumbs={[{ label: "Approvals" }]}
      title="Approvals"
      description="Deleting an account now, moving workspace ownership and large refunds need a second admin. Approving runs the request as its preview shows; if the target changed since, nothing runs and the requester asks again."
    >
      <FilterBar
        searchKey={null}
        selects={[
          { key: "status", label: "Status", emptyLabel: "Waiting", options: [{ value: "ALL", label: "Any status" }, ...optionsOf(APPROVAL_STATUS).filter((o) => o.value !== "PENDING")] },
          { key: "mine", label: "Asked by", emptyLabel: "Anyone", options: [{ value: "yes", label: "Me" }] },
        ]}
      />
      {!perms.approve ? <p className="text-muted-foreground text-sm">Your role can see requests but not decide them.</p> : null}

      {page.rows.length === 0 ? (
        <EmptyNote>{status === "PENDING" ? "Nothing is waiting for a second admin." : "No requests match these filters."}</EmptyNote>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Requests">
          {page.rows.map((r) => {
            const p = toActionPreview(r.preview);
            const href = targetHref(r);
            const waiting = r.status === "PENDING";
            return (
              <li key={r.id} className="border-border bg-card rounded-lg border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {approvalActionLabel(r.action)} <Chip table={APPROVAL_STATUS} value={r.status} />
                      {href ? <Link className="text-sm font-normal hover:underline" href={href}>Open target</Link> : null}
                    </p>
                    <p className="text-muted-foreground text-sm">
                      {r.mine ? "You" : r.requestedBy.name} asked <Day iso={r.createdAt} ctx={ctx} time />
                      {waiting ? <> · expires <Day iso={r.expiresAt} ctx={ctx} time /></> : null}
                    </p>
                    <p className="text-sm">“{r.reason}”</p>
                  </div>
                  {waiting ? (
                    <div className="flex flex-wrap gap-2">
                      {r.mine ? (
                        <WithdrawRequest req={{ id: r.id, action: r.action }} />
                      ) : perms.approve ? (
                        <>
                          <ApproveRequest req={{ id: r.id, action: r.action, requestedBy: r.requestedBy.name, reason: r.reason, preview: r.preview }} />
                          <RejectRequest req={{ id: r.id, action: r.action, requestedBy: r.requestedBy.name }} />
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {p.changes.length ? (
                  <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[minmax(8rem,auto)_1fr]">
                    {p.changes.map((c, i) => (
                      <div key={i} className="contents">
                        <dt className="text-muted-foreground">{c.label}</dt>
                        <dd>
                          <span className="text-muted-foreground line-through decoration-1">{changeSide(c.before)}</span> → {changeSide(c.after)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
                {p.warnings.length ? <ul className="text-destructive mt-2 list-disc pl-5 text-sm">{p.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
                <p className="text-muted-foreground mt-2 text-xs">{p.undoable ? `Can be undone${p.undoHint ? `: ${p.undoHint}` : "."}` : `Can't be undone${p.undoHint ? `: ${p.undoHint}` : "."}`}</p>

                {r.decidedBy || r.error ? (
                  <p className="mt-2 text-sm">
                    {r.decidedBy ? <>{r.decidedBy.name} decided <Day iso={r.decidedAt} ctx={ctx} time />{r.decisionNote ? `: “${r.decisionNote}”` : ""}. </> : null}
                    {r.error ? <span className="text-destructive">{r.error}</span> : null}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex gap-3 text-sm">
        {f.cursor ? <Link className="hover:underline" href={withFilters(base, f, { cursor: undefined })}>Newest</Link> : null}
        {page.nextCursor ? <Link className="hover:underline" href={withFilters(base, f, { cursor: page.nextCursor })}>Older</Link> : null}
      </div>
    </AdminFrame>
  );
}
