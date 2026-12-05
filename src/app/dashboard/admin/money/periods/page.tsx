/**
 * /dashboard/admin/money/periods: closed months and invoice numbering
 * (contracts/admin.md 8.8a, adminListPeriods, adminInvoiceNumberGaps).
 * Closing a month (admin.pricing) stops edits, re-issues and voids of its
 * invoices; reopening needs admin.staff. Both need the month typed.
 */

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { ClosePeriod, ReopenPeriod } from "@/components/admin/money/books-actions";
import { closeBlocker } from "@/components/admin/money/books-labels";
import { Day, Rand } from "@/components/admin/money/money-bits";
import { saBucket } from "@/components/admin/money/money-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, type RawParams } from "@/components/admin/url-state";
import { PageSection } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { adminInvoiceNumberGaps, adminListPeriods } from "@/features/admin/console/books-queries";

export const metadata = { title: "Closed months · Nexa admin" };

const FIRST_YEAR = 2025;

const monthWords = (m: string) => new Intl.DateTimeFormat("en-ZA", { month: "long", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));

export default async function PeriodsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.periods);
  const thisMonth = saBucket(new Date(), "month");
  const thisYear = Number(thisMonth.slice(0, 4));
  const years = Array.from({ length: thisYear - FIRST_YEAR + 1 }, (_, i) => String(thisYear - i));
  const f = readFilters(await searchParams, { year: { kind: "enum", values: years } });
  const year = Number(f.year ?? thisYear);
  const [periods, gaps] = await Promise.all([adminListPeriods({ year }), adminInvoiceNumberGaps({ year })]);

  return (
    <AdminFrame
      section="money"
      crumbs={[{ label: "Closed months" }]}
      title="Closed months"
      description="Close a month once its books are done. Its invoices can then no longer be edited, re-issued or voided; corrections go on a credit note. Months are South African time."
    >
      <FilterBar searchKey={null} selects={[{ key: "year", label: "Year", emptyLabel: String(thisYear), options: years.filter((y) => y !== String(thisYear)).map((y) => ({ value: y, label: y })) }]} />

      <PageSection title={`Months in ${year}`} description={perms.pricing ? undefined : "Closing a month needs the Finance or Super admin role; reopening needs Super admin."}>
        <MiniTable
          label={`Months in ${year}`}
          headers={["Month", "State", "Invoices", "Invoiced", "Credit notes", "Drafts", ""]}
          align={[undefined, undefined, "right", "right", "right", "right"]}
          empty="No months yet."
          rows={[...periods].reverse().map((p) => {
            const blocker = closeBlocker(p, thisMonth);
            return {
              key: p.month,
              cells: [
                monthWords(p.month),
                p.closed ? (
                  <span key="s" className="flex flex-col gap-0.5">
                    <StatusChip tone="neutral">Closed</StatusChip>
                    <span className="text-muted-foreground text-xs">{p.closedBy ?? "—"}, <Day iso={p.closedAt} ctx={ctx} /></span>
                  </span>
                ) : (
                  <span key="s" className="flex flex-col gap-0.5">
                    <StatusChip tone={p.month < thisMonth ? "warning" : "info"}>{p.month < thisMonth ? "Open" : "In progress"}</StatusChip>
                    {p.reopenedAt ? <span className="text-muted-foreground text-xs">Reopened <Day iso={p.reopenedAt} ctx={ctx} />{p.reopenReason ? `: ${p.reopenReason}` : ""}</span> : null}
                  </span>
                ),
                p.invoices,
                <Rand key="t" cents={p.totalCents} dash />,
                <Rand key="c" cents={p.creditNotesCents} dash />,
                p.drafts ? <span key="d" className="text-destructive">{p.drafts}</span> : 0,
                p.closed ? (
                  perms.staff ? <ReopenPeriod key="a" month={p.month} /> : null
                ) : perms.pricing ? (
                  blocker ? <span key="a" className="text-muted-foreground text-xs">{blocker}</span> : <ClosePeriod key="a" month={p.month} />
                ) : null,
              ],
            };
          })}
        />
      </PageSection>

      <PageSection
        title={`Invoice numbers in ${year}`}
        description="Platform invoice numbers should run without gaps. Void invoices keep their numbers."
      >
        {gaps.count === 0 ? (
          <p className="text-muted-foreground text-sm">No platform invoices numbered in {year} yet.</p>
        ) : (
          <div className="flex flex-col gap-2 text-sm">
            <p>
              <span className="tabular-nums">{gaps.count.toLocaleString("en-ZA")}</span> invoices, from <code className="text-xs">{gaps.first}</code> to <code className="text-xs">{gaps.last}</code>.{" "}
              {gaps.gaps.length ? <span className="text-destructive">{gaps.gaps.length} {gaps.gaps.length === 1 ? "number is" : "numbers are"} missing.</span> : <span>None missing.</span>}
            </p>
            {gaps.gaps.length ? (
              <ul className="flex flex-wrap gap-1.5" aria-label="Missing invoice numbers">
                {gaps.gaps.slice(0, 200).map((g) => (
                  <li key={g}><code className="bg-muted rounded px-1.5 py-0.5 text-xs">{g}</code></li>
                ))}
                {gaps.gaps.length > 200 ? <li className="text-muted-foreground text-xs">and {gaps.gaps.length - 200} more</li> : null}
              </ul>
            ) : null}
          </div>
        )}
      </PageSection>
    </AdminFrame>
  );
}
