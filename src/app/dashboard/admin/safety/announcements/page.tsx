/**
 * /dashboard/admin/safety/announcements: banners shown at the top of every
 * page (contracts/admin.md 8.9, 8.10a). Write, change and take down
 * (admin.ops); reach is today's rough audience.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { FilterBar } from "@/components/admin/filter-bar";
import { MiniTable } from "@/components/admin/mini-table";
import { Day } from "@/components/admin/money/money-bits";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { AnnouncementEditor, ArchiveAnnouncement } from "@/components/admin/safety/safety-actions";
import { ANNOUNCEMENT_FILTERS, ANNOUNCEMENT_KIND, ANNOUNCEMENT_STATUS, ANNOUNCEMENT_STATUSES, audienceWords } from "@/components/admin/safety/safety-labels";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { StatusChip } from "@/components/shell/status-chip";
import { adminListAnnouncements } from "@/features/admin/console/safety-queries";

export const metadata = { title: "Announcements · Nexa admin" };

export default async function AnnouncementsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.announcements);
  const f = readFilters(await searchParams, ANNOUNCEMENT_FILTERS);
  const page = await adminListAnnouncements({ status: f.status as (typeof ANNOUNCEMENT_STATUSES)[number] | undefined, cursor: f.cursor, limit: 50 });
  const base = adminRoutes.announcements;

  return (
    <AdminFrame
      section="safety"
      crumbs={[{ label: "Announcements" }]}
      title="Announcements"
      description="Banners at the top of every page, for everyone or for the people you choose. Use them for planned downtime, known problems and news."
      actions={perms.ops ? <AnnouncementEditor /> : undefined}
    >
      <FilterBar searchKey={null} selects={[{ key: "status", label: "Showing", options: ANNOUNCEMENT_STATUSES.map((s) => ({ value: s, label: ANNOUNCEMENT_STATUS[s].label })) }]} />
      <MiniTable
        label="Announcements"
        headers={["Announcement", "Kind", "State", "Shows", "For", "Reach", "Closed by", ""]}
        align={[undefined, undefined, undefined, undefined, undefined, "right", "right"]}
        empty={f.status ? "None in this state." : "No announcements yet."}
        rows={page.rows.map((a) => ({
          key: a.id,
          cells: [
            <span key="t" className="flex max-w-sm flex-col">
              <span className="font-medium">{a.title}</span>
              <span className="text-muted-foreground line-clamp-2 text-xs">{a.body}</span>
              <span className="text-muted-foreground text-xs">By {a.createdBy?.name ?? "—"}</span>
            </span>,
            <StatusChip key="k" tone={ANNOUNCEMENT_KIND[a.kind].tone}>{ANNOUNCEMENT_KIND[a.kind].label}</StatusChip>,
            <StatusChip key="s" tone={ANNOUNCEMENT_STATUS[a.status].tone}>{ANNOUNCEMENT_STATUS[a.status].label}</StatusChip>,
            <span key="w" className="flex flex-col text-xs">
              <Day iso={a.startsAt} ctx={ctx} time />
              <span className="text-muted-foreground">to <Day iso={a.endsAt} ctx={ctx} time /></span>
            </span>,
            <span key="f" className="text-xs">{audienceWords(a)}</span>,
            a.reach.toLocaleString("en-ZA"),
            a.dismissible ? a.dismissals.toLocaleString("en-ZA") : <span key="d" className="text-muted-foreground text-xs">Can&apos;t close</span>,
            perms.ops && a.status !== "archived" ? (
              <span key="x" className="flex gap-2">
                <AnnouncementEditor announcement={a} />
                <ArchiveAnnouncement announcement={{ id: a.id, title: a.title, live: a.status === "live" }} />
              </span>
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
