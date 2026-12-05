/**
 * /dashboard/admin/ops: platform health (contracts/admin.md 5). Scheduled
 * jobs (adminJobHealth), the email queue (adminEmailHealth) and drift
 * between the service catalogue in code and the database
 * (adminServiceDrift).
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { Day } from "@/components/admin/money/money-bits";
import { EMAIL_STATUS, scheduleWords, waitWords } from "@/components/admin/ops/ops-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { PageSection } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { adminEmailHealth, adminJobHealth, adminServiceDrift } from "@/features/admin/console/ops-queries";

export const metadata = { title: "Platform health · Nexa admin" };

export default async function OpsPage() {
  const { ctx } = await requireAdminPage(adminRoutes.ops);
  const [jobs, email, drift] = await Promise.all([adminJobHealth(), adminEmailHealth(), adminServiceDrift()]);
  const stale = jobs.filter((j) => j.stale && j.lastRunAt).length;
  const never = jobs.filter((j) => !j.lastRunAt).length;
  const oldestMin = email.oldestQueuedAt ? Math.round((Date.now() - new Date(email.oldestQueuedAt).getTime()) / 60_000) : null;

  return (
    <AdminFrame section="ops" title="Platform health" description="Scheduled jobs, the email queue, and whether the service catalogue in the database matches the code.">
      <PageSection
        title="Scheduled jobs"
        description={[
          stale ? `${stale} ${stale === 1 ? "job hasn't" : "jobs haven't"} succeeded on time.` : "No job is late.",
          never ? `${never} never ran against this database.` : "",
        ].filter(Boolean).join(" ")}
        actions={<Link className="text-sm hover:underline" href={adminRoutes.jobs}>All runs</Link>}
      >
        <MiniTable
          label="Scheduled jobs"
          headers={["Job", "Runs", "State", "Last success", "Runs, 24 h", "Failed, 24 h", "Last error"]}
          align={[undefined, undefined, undefined, undefined, "right", "right"]}
          empty="No jobs registered."
          rows={jobs.map((j) => ({
            key: j.job,
            cells: [
              <Link key="j" className="hover:underline" href={`${adminRoutes.jobs}?job=${encodeURIComponent(j.job)}`}><code className="text-xs">{j.job}</code></Link>,
              <span key="s" className="text-xs" title={j.schedule}>{scheduleWords(j.schedule)}</span>,
              !j.lastRunAt ? <StatusChip key="st">Never run</StatusChip> : j.stale ? <StatusChip key="st" tone="danger">Late</StatusChip> : <StatusChip key="st" tone="success">On time</StatusChip>,
              <Day key="ok" iso={j.lastOkAt} ctx={ctx} time />,
              j.runs24h,
              j.failures24h ? <Link key="f" className="text-destructive hover:underline" href={`${adminRoutes.jobs}?job=${encodeURIComponent(j.job)}&ok=no`}>{j.failures24h}</Link> : 0,
              <span key="e" className="text-muted-foreground line-clamp-2 text-xs">{j.lastError ?? "—"}</span>,
            ],
          }))}
        />
      </PageSection>

      <PageSection
        title="Email, last 24 hours"
        description={oldestMin !== null && oldestMin > 10 ? `The oldest queued email has waited ${waitWords(oldestMin)}.` : "Nothing is stuck in the queue."}
        actions={<Link className="text-sm hover:underline" href={adminRoutes.emails}>Email queue</Link>}
      >
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Object.entries(EMAIL_STATUS).map(([s, l]) => (
            <Link key={s} href={`${adminRoutes.emails}?status=${s}`} className="border-border bg-card hover:bg-muted/50 rounded-lg border p-3">
              <p className="text-muted-foreground text-xs">{l.label}</p>
              <p className={`mt-1 text-xl font-semibold tabular-nums ${s === "FAILED" && email.last24h.FAILED ? "text-destructive" : ""}`}>{(email.last24h[s as keyof typeof email.last24h] ?? 0).toLocaleString("en-ZA")}</p>
            </Link>
          ))}
        </div>
      </PageSection>

      <PageSection title="Service catalogue" description={drift.items.length ? `${drift.items.length} services differ. Fix by running ${drift.fix} against this database.` : "The database matches the code."}>
        {drift.items.length ? (
          <MiniTable
            label="Service catalogue drift"
            headers={["Service", "Differs in", "In code", "In the database"]}
            empty="None."
            rows={drift.items.map((d) => ({
              key: d.key,
              cells: [
                <code key="k" className="text-xs">{d.key}</code>,
                d.differs.join(", "),
                <code key="c" className="text-xs">{d.code ? `${d.code.name} · ${d.code.kind} · ${d.code.tier} · ${d.code.status}${d.code.meter ? ` · ${d.code.meter}` : ""}` : "—"}</code>,
                <code key="d" className="text-xs">{d.db ? `${d.db.name} · ${d.db.kind} · ${d.db.tier} · ${d.db.status}${d.db.meter ? ` · ${d.db.meter}` : ""}` : "—"}</code>,
              ],
            }))}
          />
        ) : null}
      </PageSection>
    </AdminFrame>
  );
}
