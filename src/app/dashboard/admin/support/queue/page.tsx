/**
 * /dashboard/admin/support/queue: every support query, Nexa's and
 * workspaces', with reply and resolve timers in business hours
 * (contracts/admin.md 8.14, 8.14a, adminSupportQueue). Assign
 * (admin.accounts), add internal notes, CSV `support`. Answering stays in
 * the Support inbox.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { FilterBar } from "@/components/admin/filter-bar";
import { MiniTable } from "@/components/admin/mini-table";
import { Day, WsLink } from "@/components/admin/money/money-bits";
import { moneyExportHref } from "@/components/admin/money/money-labels";
import { AddSupportNote, AssignSupportQuery } from "@/components/admin/privacy/privacy-actions";
import { ROUTE_LABEL, SUPPORT_FILTERS, SUPPORT_STATUS, SUPPORT_STATUSES, SUPPORT_TOPICS, TOPIC_SHORT, businessWords, readAssignee, type SupportTopicKey } from "@/components/admin/privacy/privacy-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { StatusChip } from "@/components/shell/status-chip";
import { Button } from "@/components/ui/button";
import { adminListCannedReplies, adminSupportQueue } from "@/features/admin/console/privacy-queries";
import { adminListStaff } from "@/features/admin/console/staff-queries";
import { supportRoutes } from "@/features/support/support-ui";

export const metadata = { title: "Support queue · Nexa admin" };

export default async function SupportQueuePage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms, viewer } = await requireAdminPage(adminRoutes.supportQueue);
  const f = readFilters(await searchParams, SUPPORT_FILTERS);
  const assignee = readAssignee(f.assignedToId);
  const [page, staffRows, replies] = await Promise.all([
    adminSupportQueue({
      status: f.status as (typeof SUPPORT_STATUSES)[number] | undefined,
      topic: f.topic as SupportTopicKey | undefined,
      route: f.route as "NEXA" | "WORKSPACE" | undefined,
      assignedToId: assignee,
      overdue: f.overdue === "yes" || undefined,
      cursor: f.cursor,
      limit: 50,
    }),
    adminListStaff(),
    adminListCannedReplies(),
  ]);
  const staff = staffRows.map((s) => ({ id: s.id, name: s.name }));
  const replyList = replies.map((r) => ({ id: r.id, title: r.title, body: r.body }));
  const base = adminRoutes.supportQueue;
  const me = viewer.user.id;

  return (
    <AdminFrame
      section="ops"
      crumbs={[{ label: "Support queue" }]}
      title="Support queue"
      description="Every query, Nexa's and workspaces', newest activity first. Timers count business hours (weekdays 08:00 to 17:00): a first reply is due within 1 business day and a resolution within 5. Answer Nexa's queries from the Support inbox."
    >
      <nav aria-label="Quick views" className="flex flex-wrap gap-3 text-sm">
        <Link className="hover:underline" href={withFilters(base, {}, { assignedToId: me })}>Assigned to me</Link>
        <Link className="hover:underline" href={withFilters(base, {}, { assignedToId: "none", status: "OPEN" })}>Waiting, nobody assigned</Link>
        <Link className="hover:underline" href={withFilters(base, {}, { overdue: "yes" })}>Past their timers</Link>
      </nav>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FilterBar
          searchKey={null}
          selects={[
            { key: "status", label: "Status", options: SUPPORT_STATUSES.map((s) => ({ value: s, label: SUPPORT_STATUS[s].label })) },
            { key: "topic", label: "Topic", options: SUPPORT_TOPICS.map((t) => ({ value: t, label: TOPIC_SHORT[t] })) },
            { key: "route", label: "Who answers", options: [{ value: "NEXA", label: "Nexa" }, { value: "WORKSPACE", label: "The workspace" }] },
            { key: "assignedToId", label: "Assigned to", options: [{ value: "none", label: "Nobody" }, ...staff.map((s) => ({ value: s.id, label: s.name }))] },
            { key: "overdue", label: "Timers", options: [{ value: "yes", label: "Past their timers" }] },
          ]}
        />
        <Button asChild size="sm" variant="outline">
          <a href={moneyExportHref("support", { status: f.status, topic: f.topic, route: f.route, assignedToId: assignee, overdue: f.overdue === "yes" ? "true" : undefined })}>Download CSV</a>
        </Button>
      </div>
      {f.overdue === "yes" ? <p className="text-muted-foreground text-xs">This view filters one page of the queue at a time, so a page can be short; use Older to see more.</p> : null}
      <MiniTable
        label="Support queue"
        headers={["Query", "From", "Topic", "Status", "First reply", "Resolved in", "Assigned", ""]}
        empty="No queries match."
        rows={page.rows.map((q) => ({
          key: q.id,
          cells: [
            <span key="q" className="flex max-w-xs flex-col">
              {q.route === "NEXA" ? (
                <Link className="font-medium hover:underline" href={supportRoutes.query(q.id)}>#{q.number} {q.subject}</Link>
              ) : (
                <span className="font-medium">#{q.number} {q.subject}</span>
              )}
              <span className="text-muted-foreground text-xs">
                {ROUTE_LABEL[q.route]} answers · last activity <Day iso={q.lastActivityAt} ctx={ctx} time />
              </span>
            </span>,
            <span key="f" className="flex flex-col text-xs">
              {q.requester.userId ? <Link className="hover:underline" href={adminRoutes.account(q.requester.userId)}>{q.requester.name}</Link> : q.requester.name}
              {q.workspace ? <WsLink ws={q.workspace} /> : null}
            </span>,
            TOPIC_SHORT[q.topic],
            <span key="s" className="flex flex-col items-start gap-1">
              <StatusChip tone={SUPPORT_STATUS[q.status].tone}>{SUPPORT_STATUS[q.status].label}</StatusChip>
              {q.breached ? <StatusChip tone="danger">Past its timer</StatusChip> : null}
            </span>,
            q.firstStaffReplyAt ? businessWords(q.firstReplyMinutes) : <span key="r" className="text-muted-foreground">Waiting {businessWords(q.firstReplyMinutes)}</span>,
            q.closedAt ? businessWords(q.resolveMinutes) : <span key="v" className="text-muted-foreground">{q.resolveMinutes === null ? "Still open" : `Open ${businessWords(q.resolveMinutes)}`}</span>,
            q.assignedTo?.name ?? <span key="a" className="text-muted-foreground">Nobody</span>,
            <span key="x" className="flex flex-wrap items-start gap-2">
              {perms.accounts ? <AssignSupportQuery query={{ id: q.id, number: q.number, assignedToId: q.assignedTo?.id ?? null }} staff={staff} /> : null}
              <AddSupportNote query={{ id: q.id, number: q.number }} replies={replyList} />
            </span>,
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
