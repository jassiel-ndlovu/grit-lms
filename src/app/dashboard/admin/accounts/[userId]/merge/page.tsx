/**
 * /dashboard/admin/accounts/[userId]/merge?with=<otherId>: merge a
 * duplicate into this account (contracts/admin.md 3.5, 8.15). The plan
 * (adminPlanMerge) lists what would move and what stops it; the merge
 * (adminMergeAccounts) needs admin.merge, the duplicate's confirm token and
 * a second admin's approval. There is no unmerge.
 */

import Link from "next/link";
import { CheckCircle2, XCircle } from "lucide-react";

import { AdminFrame } from "@/components/admin/admin-frame";
import { FilterBar } from "@/components/admin/filter-bar";
import { MiniTable } from "@/components/admin/mini-table";
import { JsonPane } from "@/components/admin/raw";
import { MergeAccounts } from "@/components/admin/privacy/privacy-actions";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters } from "@/components/admin/url-state";
import { PageSection } from "@/components/shell/page-frame";
import { EmptyState } from "@/components/ui/empty-state";
import { adminGetAccount, adminPlanMerge } from "@/features/admin/console/account-queries";

export const metadata = { title: "Merge accounts · Nexa admin" };

export default async function MergePage({ params, searchParams }: { params: Promise<{ userId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { userId } = await params;
  const { perms } = await requireAdminPage(adminRoutes.account(userId));
  const { with: other } = readFilters(await searchParams, { with: { kind: "id" } });

  let plan: Awaited<ReturnType<typeof adminPlanMerge>> | null = null;
  let names: { keep: string; merge: string; mergeToken: string } | null = null;
  let problem: string | null = null;
  if (other) {
    if (other === userId) problem = "That's the same account. Paste the id of the duplicate.";
    else {
      try {
        const [p, k, m] = await Promise.all([adminPlanMerge({ keepUserId: userId, mergeUserId: other }), adminGetAccount({ userId }), adminGetAccount({ userId: other })]);
        plan = p;
        names = { keep: k.user.name, merge: m.user.name, mergeToken: m.user.confirmToken };
      } catch (e) {
        problem = e instanceof Error ? e.message.replace(/^[A-Z_]+:\s*/, "") : "We couldn't plan this merge.";
      }
    }
  }
  const total = plan?.moves.reduce((n, m) => n + m.rows, 0) ?? 0;

  return (
    <AdminFrame
      section="accounts"
      type="record"
      crumbs={[{ label: "Account", href: adminRoutes.account(userId) }, { label: "Merge" }]}
      title="Merge two accounts"
      description="Move everything from a duplicate account into this one. Check the plan first: nothing changes until you ask to merge and a second admin approves."
    >
      <FilterBar searchKey="with" searchLabel="User id of the duplicate to merge in" />
      {problem ? <p role="alert" className="text-destructive text-sm">{problem}</p> : null}
      {!other ? (
        <EmptyState compact title="Paste the duplicate's user id" description="Find it with Ctrl+K or on the Accounts list. The account on this page is the one that stays." />
      ) : plan ? (
        <>
          <p className="text-sm">
            Keep <strong>{plan.keep.email}</strong>, merge in <strong>{plan.merge.email}</strong>: {total.toLocaleString("en-ZA")} rows would move.
          </p>
          <p className={plan.canMerge ? "text-success flex items-center gap-2 text-sm font-medium" : "text-destructive flex items-center gap-2 text-sm font-medium"}>
            {plan.canMerge ? <CheckCircle2 aria-hidden className="size-4" /> : <XCircle aria-hidden className="size-4" />}
            {plan.canMerge ? "Nothing stops this merge." : `${plan.conflicts.length} ${plan.conflicts.length === 1 ? "thing stops" : "things stop"} this merge.`}
          </p>
          {plan.conflicts.length ? (
            <PageSection title="What stops it">
              <MiniTable label="Conflicts" headers={["Code", "Detail"]} empty="" rows={plan.conflicts.map((c, i) => ({ key: `${c.code}-${i}`, cells: [<code key="c">{c.code}</code>, c.detail] }))} />
            </PageSection>
          ) : null}
          <PageSection title="Rows that would move">
            <MiniTable label="Moves" headers={["Table", "Rows"]} align={[undefined, "right"]} empty="No rows would move." rows={plan.moves.map((m) => ({ key: m.table, cells: [<code key="t">{m.table}</code>, m.rows.toLocaleString("en-ZA")] }))} />
          </PageSection>
          {plan.canMerge && names ? (
            perms.merge ? (
              <div className="flex flex-wrap items-center gap-3">
                <MergeAccounts keep={{ id: userId, name: names.keep }} merge={{ id: plan.merge.id, name: names.merge, confirmToken: names.mergeToken }} />
                <p className="text-muted-foreground text-sm">A second admin approves it on Approvals. There is no unmerge.</p>
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">Merging needs the merge permission.</p>
            )
          ) : null}
          <p className="text-muted-foreground text-sm">
            Who-did-what history (audit rows, created by, decided by) stays as it was. The duplicate&apos;s{" "}
            <Link className="font-medium hover:underline" href={adminRoutes.account(other)}>own page</Link> shows it as merged afterwards.
          </p>
          <JsonPane value={plan} title="Merge plan" />
        </>
      ) : null}
    </AdminFrame>
  );
}
