/**
 * /dashboard/admin/support/replies: saved replies staff start an answer or
 * a note from (contracts/admin.md 8.14a, adminListCannedReplies). Write,
 * change and archive need admin.accounts.
 */

import { AdminFrame } from "@/components/admin/admin-frame";
import { FilterBar } from "@/components/admin/filter-bar";
import { MiniTable } from "@/components/admin/mini-table";
import { Day } from "@/components/admin/money/money-bits";
import { ArchiveCannedReply, SaveCannedReply } from "@/components/admin/privacy/privacy-actions";
import { SUPPORT_TOPICS, TOPIC_SHORT, type SupportTopicKey } from "@/components/admin/privacy/privacy-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, type RawParams } from "@/components/admin/url-state";
import { adminListCannedReplies } from "@/features/admin/console/privacy-queries";

export const metadata = { title: "Saved replies · Nexa admin" };

const FILTERS = { q: { kind: "text", max: 80 }, topic: { kind: "enum", values: SUPPORT_TOPICS } } as const;

export default async function CannedRepliesPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.cannedReplies);
  const f = readFilters(await searchParams, FILTERS);
  const rows = await adminListCannedReplies({ q: f.q, topic: f.topic as SupportTopicKey | undefined });

  return (
    <AdminFrame
      section="ops"
      crumbs={[{ label: "Saved replies" }]}
      title="Saved replies"
      description="Text staff start an answer or an internal note from. Keep them short and general; no names of people."
      actions={perms.accounts ? <SaveCannedReply /> : undefined}
    >
      <FilterBar searchLabel="Words in the title or text" selects={[{ key: "topic", label: "Topic", options: SUPPORT_TOPICS.map((t) => ({ value: t, label: TOPIC_SHORT[t] })) }]} />
      <MiniTable
        label="Saved replies"
        headers={["Reply", "Topic", "Changed", ""]}
        empty={f.q || f.topic ? "None match." : "No saved replies yet."}
        rows={rows.map((r) => ({
          key: r.id,
          cells: [
            <span key="t" className="flex max-w-xl flex-col">
              <span className="font-medium">{r.title}</span>
              <span className="text-muted-foreground line-clamp-3 text-xs whitespace-pre-line">{r.body}</span>
            </span>,
            r.topic ? TOPIC_SHORT[r.topic] : "Any",
            <span key="c" className="flex flex-col text-xs">
              <Day iso={r.updatedAt} ctx={ctx} />
              <span className="text-muted-foreground">by {r.createdBy?.name ?? "—"}</span>
            </span>,
            perms.accounts ? (
              <span key="x" className="flex gap-2">
                <SaveCannedReply reply={{ id: r.id, title: r.title, body: r.body, topic: r.topic }} />
                <ArchiveCannedReply reply={{ id: r.id, title: r.title }} />
              </span>
            ) : null,
          ],
        }))}
      />
    </AdminFrame>
  );
}
