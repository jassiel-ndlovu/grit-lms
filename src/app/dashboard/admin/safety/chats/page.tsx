/**
 * /dashboard/admin/safety/chats: study chats where a student's message
 * raised a concern, every workspace, newest flag first (contracts/admin.md
 * 8.10a, adminFlaggedStudyChats). Reading a whole chat needs
 * admin.security, takes a reason and is audited.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { FilterBar } from "@/components/admin/filter-bar";
import { MiniTable } from "@/components/admin/mini-table";
import { Day, IdFilterChips, PersonLink, WsLink } from "@/components/admin/money/money-bits";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { ReadStudyChat } from "@/components/admin/safety/safety-actions";
import { CHAT_FILTERS, concernOf } from "@/components/admin/safety/safety-labels";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { StatusChip } from "@/components/shell/status-chip";
import { adminFlaggedStudyChats } from "@/features/admin/console/safety-queries";

export const metadata = { title: "Flagged study chats · Nexa admin" };

export default async function FlaggedChatsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.flaggedChats);
  const f = readFilters(await searchParams, CHAT_FILTERS);
  const from = f.from ? `${f.from}T00:00:00+02:00` : undefined;
  const to = f.to ? `${f.to}T23:59:59+02:00` : undefined;
  const page = await adminFlaggedStudyChats({ workspaceId: f.workspaceId, from, to, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.flaggedChats;

  return (
    <AdminFrame
      section="safety"
      crumbs={[{ label: "Flagged study chats" }]}
      title="Flagged study chats"
      description="Chats where the study assistant flagged a student's message: a risk to their wellbeing or safety, or a question about honesty. The workspace's tutors see these first and get a risk alert; this is the view across Nexa."
    >
      <FilterBar
        searchKey={null}
        dates={[
          { key: "from", label: "Flagged from" },
          { key: "to", label: "To" },
        ]}
      />
      <IdFilterChips base={base} f={f} keys={["workspaceId"]} lead="Only chats in" />
      {!perms.security ? <p className="text-muted-foreground text-sm">Reading a whole chat needs the security permission. You can see the flagged message.</p> : null}
      <MiniTable
        label="Flagged study chats"
        headers={["Flagged", "Concern", "Student", "Course", "Workspace", "Flagged message", ""]}
        empty="No flagged chats."
        rows={page.rows.map((c) => ({
          key: c.id,
          cells: [
            <Day key="d" iso={c.flaggedAt} ctx={ctx} time />,
            <span key="c" className="flex flex-col items-start gap-1">
              <StatusChip tone={concernOf(c.concern).tone}>{concernOf(c.concern).label}</StatusChip>
              {c.riskAlertId ? <span className="text-muted-foreground text-xs">Risk alert open</span> : null}
            </span>,
            <PersonLink key="s" person={c.student} tab="profile" />,
            c.course.name,
            <span key="w" className="flex flex-col">
              <WsLink ws={c.workspace} />
              <Link className="text-muted-foreground text-xs hover:underline" href={withFilters(base, f, { workspaceId: c.workspace.id })}>Only this workspace</Link>
            </span>,
            <span key="e" className="line-clamp-3 max-w-md text-xs">{c.excerpt || "—"}</span>,
            perms.security ? <ReadStudyChat key="r" chat={{ chatId: c.chatId, student: c.student.name, course: c.course.name }} /> : null,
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
