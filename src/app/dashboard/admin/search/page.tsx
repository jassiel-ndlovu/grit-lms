/**
 * /dashboard/admin/search?q=: the admin console's global search. Accounts,
 * workspaces, platform and fee invoices, payments and discount codes by
 * name, email, number, reference or exact id (features/search, searchAsAdmin).
 * The same hits show in the Ctrl+K palette; this page lists more of them.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { FilterBar } from "@/components/admin/filter-bar";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters } from "@/components/admin/url-state";
import { EmptyState } from "@/components/ui/empty-state";
import { searchForUser } from "@/features/search/queries";
import { auth } from "@/lib/auth";

export const metadata = { title: "Search · Nexa admin" };

export default async function AdminSearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminPage(adminRoutes.search());
  const { q } = readFilters(await searchParams, { q: { kind: "text", max: 120 } });
  const session = await auth();
  const groups = q && session ? await searchForUser(session, q) : [];

  return (
    <AdminFrame
      section={null}
      crumbs={[{ label: "Search" }]}
      title="Search"
      description="Find an account, workspace, invoice, payment or discount code by name, email, number, reference or id."
    >
      <FilterBar searchLabel="Name, email, invoice number, payment reference or id" />
      {!q ? (
        <EmptyState compact title="Type at least two characters" description="Paste an id to jump straight to the record. Ctrl+K opens the same search on any page." />
      ) : groups.length === 0 ? (
        <EmptyState compact title={`Nothing matches “${q}”`} description="Check the spelling, or try part of the email or the full id." />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {groups.map((g) => (
            <section key={g.key} aria-labelledby={`g-${g.key}`} className="space-y-2">
              <h2 id={`g-${g.key}`} className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {g.label} <span className="tabular-nums">({g.hits.length})</span>
              </h2>
              <ul className="border-border divide-border divide-y rounded-md border">
                {g.hits.map((h) => (
                  <li key={h.id}>
                    <Link href={h.href} className="hover:bg-muted/50 block px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="block text-sm font-medium">{h.title}</span>
                      {h.subtitle ? <span className="text-muted-foreground block truncate text-xs">{h.subtitle}</span> : null}
                      <span className="text-muted-foreground block font-mono text-[0.6875rem]">{h.id}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </AdminFrame>
  );
}
