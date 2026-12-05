/**
 * /dashboard/admin/accounts/[userId]/merge?with=<otherId>: the merge dry
 * run (contracts/admin.md 3.5, adminPlanMerge). Draft 1 only plans: it
 * lists the rows that would move into this account and what stops it. The
 * merge itself comes with A's Draft 2, after the owner reviews real plans.
 */

import Link from "next/link";
import { CheckCircle2, XCircle } from "lucide-react";

import { AdminFrame } from "@/components/admin/admin-frame";
import { FilterBar } from "@/components/admin/filter-bar";
import { MiniTable } from "@/components/admin/mini-table";
import { JsonPane } from "@/components/admin/raw";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters } from "@/components/admin/url-state";
import { PageSection } from "@/components/shell/page-frame";
import { EmptyState } from "@/components/ui/empty-state";
import { adminPlanMerge } from "@/features/admin/console/account-queries";

export const metadata = { title: "Merge accounts · Nexa admin" };

export default async function MergePage({ params, searchParams }: { params: Promise<{ userId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { userId } = await params;
  await requireAdminPage(adminRoutes.account(userId));
  const { with: other } = readFilters(await searchParams, { with: { kind: "id" } });

  let plan: Awaited<ReturnType<typeof adminPlanMerge>> | null = null;
  let problem: string | null = null;
  if (other) {
    if (other === userId) problem = "That's the same account. Paste the id of the duplicate.";
    else {
      try {
        plan = await adminPlanMerge({ keepUserId: userId, mergeUserId: other });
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
      description="See what would move from a duplicate account into this one, and what would stop it. Nothing changes on this page."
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
          <p className="text-muted-foreground text-sm">
            Merging itself isn&apos;t switched on yet: it comes after the owner reviews a few plans like this one. To tidy up now, suspend or delete the duplicate from{" "}
            <Link className="font-medium hover:underline" href={adminRoutes.account(other)}>its page</Link>.
          </p>
          <JsonPane value={plan} title="Merge plan" />
        </>
      ) : null}
    </AdminFrame>
  );
}
