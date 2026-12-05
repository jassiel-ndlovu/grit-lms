/**
 * /dashboard/admin/ops/emails: the outgoing email queue
 * (contracts/admin.md 5, adminListEmails), never with the email's data.
 * Resend a sent or failed one, stop a queued or failed one, or stop all
 * queued mail to an address. CSV kind `emails`.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { AdminTable, type AdminColumn, type AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { Chip, Day, EmptyNote, IdFilterChips } from "@/components/admin/money/money-bits";
import { moneyExportHref, optionsOf } from "@/components/admin/money/money-labels";
import { ResendEmail, SuppressAddress, SuppressEmail } from "@/components/admin/ops/ops-actions";
import { EMAIL_FILTERS, EMAIL_STATUS, untilExclusive } from "@/components/admin/ops/ops-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { adminListEmails } from "@/features/admin/console/ops-queries";
export const metadata = { title: "Email queue · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Queued" },
  { header: "To" },
  { header: "Email" },
  { header: "Status" },
  { header: "Tries", align: "right", hideBelow: "md" },
  { header: "Sent or next try", hideBelow: "md" },
  { header: "Last error", hideBelow: "lg" },
  { header: "" },
];

export default async function EmailsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.emails);
  const f = readFilters(await searchParams, EMAIL_FILTERS);
  const until = untilExclusive(f.until);
  const page = await adminListEmails({ to: f.to, status: f.status as never, template: f.template, workspaceId: f.workspaceId, from: f.from, until, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.emails;

  const rows: AdminRow[] = page.rows.map((e) => {
    const facts = { id: e.id, to: e.to, template: e.template };
    return {
      id: e.id,
      tone: e.status === "FAILED" ? "danger" : e.status === "SUPPRESSED" ? "muted" : undefined,
      cells: [
        <Day key="a" iso={e.at} ctx={ctx} time />,
        <span key="t" className="text-sm">{e.to}</span>,
        <span key="tp" className="flex flex-col">
          <Link className="hover:underline" href={withFilters(base, f, { template: e.template })}><code className="text-xs">{e.template}</code></Link>
          <span className="text-muted-foreground text-xs">{e.category.toLowerCase()} · {e.priority.toLowerCase()}</span>
        </span>,
        <Chip key="s" table={EMAIL_STATUS} value={e.status} />,
        <span key="n" className="tabular-nums">{e.attempts}</span>,
        <Day key="x" iso={e.sentAt ?? (e.status === "QUEUED" || e.status === "FAILED" ? e.nextAttemptAt : null)} ctx={ctx} time />,
        <span key="err" className="text-destructive line-clamp-2 text-xs">{e.lastError ?? ""}</span>,
        <span key="act" className="flex gap-1">
          {perms.ops && (e.status === "SENT" || e.status === "FAILED") && e.priority !== "AUTH" ? <ResendEmail email={facts} /> : null}
          {perms.ops && (e.status === "QUEUED" || e.status === "FAILED") ? <SuppressEmail email={facts} /> : null}
        </span>,
      ],
      csv: [e.at, e.to, e.template, e.category, e.priority, e.status, e.attempts, e.sentAt, e.nextAttemptAt, e.lastError, e.workspaceId, e.userId, e.id],
    };
  });

  return (
    <AdminFrame section="ops" crumbs={[{ label: "Email queue" }]} title="Email queue" description="Every email Nexa sent or is about to send, newest first. The contents aren't shown: they can hold sign-in links." actions={perms.ops ? <SuppressAddress /> : null}>
      <FilterBar
        searchKey="to"
        searchLabel="Recipient email, or part of it"
        selects={[{ key: "status", label: "Status", options: optionsOf(EMAIL_STATUS) }]}
        dates={[
          { key: "from", label: "From" },
          { key: "until", label: "To" },
        ]}
      />
      <IdFilterChips base={base} f={f} keys={["template", "workspaceId"]} lead="Only emails with" />
      <AdminTable
        label="Email queue"
        columns={COLUMNS}
        rows={rows}
        csvHeaders={["queuedAt", "to", "template", "category", "priority", "status", "attempts", "sentAt", "nextAttemptAt", "lastError", "workspaceId", "userId", "id"]}
        csvName="emails"
        exportHref={moneyExportHref("emails", { ...f, until })}
        olderHref={page.nextCursor ? withFilters(base, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(base, f, { cursor: undefined }) : null}
        empty={<EmptyNote>No emails match these filters.</EmptyNote>}
      />
    </AdminFrame>
  );
}
