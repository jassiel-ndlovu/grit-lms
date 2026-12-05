/**
 * AdminHome: the Nexa admin's /dashboard. Platform KPIs from A's
 * adminPlatformKpis (contracts/admin.md Draft 1.1), each linking to the
 * filtered list behind it, plus search and what needs attention today.
 * Server component.
 */

import Link from "next/link";
import { AlertTriangle, ArrowRight, Search } from "lucide-react";

import { PageFrame, PageSection, PageTitle } from "@/components/shell/page-frame";
import { Card } from "@/components/ui/card";
import { Kbd } from "@/components/ui/kbd";
import { adminPlatformKpis } from "@/features/admin/console/account-queries";
import { adminPendingApprovalCount } from "@/features/admin/console/staff-queries";
import { formatRand } from "@/features/courses/lib/billing-ui";

import { KIND_LABEL, ACCOUNT_KINDS } from "./accounts/account-labels";
import { usd } from "./ops/ai-labels";
import { attentionItems, type PlatformKpis } from "./home-rules";
import { enforceAdminSignIn } from "./require-admin";
import { adminRoutes } from "./routes";

const STATE_LABEL: Record<string, string> = {
  TRIAL: "Trial",
  ACTIVE: "Paying",
  PAST_DUE: "Past due",
  READ_ONLY: "Read-only",
  COMPED: "Free of charge",
  CANCELLED: "Cancelled",
};

function Tile({ label, value, href, tone }: { label: string; value: React.ReactNode; href?: string; tone?: "danger" | "warning" }) {
  const card = (
    <Card className="group-hover:border-foreground/20 group-focus-visible:ring-ring h-full gap-1 p-4 transition-colors group-focus-visible:ring-2">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className={`font-display text-2xl tabular-nums ${tone === "danger" ? "text-destructive" : tone === "warning" ? "text-warning" : ""}`}>{value}</p>
    </Card>
  );
  return href ? (
    <Link href={href} className="group outline-none">
      {card}
    </Link>
  ) : (
    card
  );
}

export async function AdminHome({ firstName }: { firstName: string }) {
  await enforceAdminSignIn("/dashboard");
  const [k, pendingApprovals]: [PlatformKpis, number] = await Promise.all([adminPlatformKpis(), adminPendingApprovalCount()]);
  const attention = attentionItems(k, { pendingApprovals });
  const n = (v: number) => v.toLocaleString("en-ZA").replace(/ /g, " ");

  return (
    <PageFrame type="home" width="full" breadcrumb={[{ label: "Nexa admin" }]} helpHref={null}>
      <PageTitle eyebrow={`Welcome, ${firstName}`} title="Platform overview" description="Every account, workspace and rand on Nexa. Each number opens the list behind it." />

      <form action={adminRoutes.search()} role="search" className="relative max-w-xl">
        <Search aria-hidden className="text-muted-foreground absolute top-2.5 left-3 size-4" />
        <input
          name="q"
          type="search"
          placeholder="Search accounts, workspaces, invoices, payments, codes or ids"
          aria-label="Search the console"
          className="border-input bg-background h-9 w-full rounded-md border pr-16 pl-9 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <span className="absolute top-2 right-3 hidden gap-1 md:flex">
          <Kbd>Ctrl</Kbd>
          <Kbd>K</Kbd>
        </span>
      </form>

      {attention.length ? (
        <PageSection title="Needs attention">
          <ul className="border-border divide-border divide-y rounded-md border">
            {attention.map((a) => (
              <li key={a.key}>
                {a.href ? (
                  <Link href={a.href} className="hover:bg-muted/50 flex items-center gap-3 px-4 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <AlertTriangle aria-hidden className={a.tone === "danger" ? "text-destructive size-4" : "text-warning size-4"} />
                    <span className="flex-1">{a.label}</span>
                    <ArrowRight aria-hidden className="text-muted-foreground size-4" />
                  </Link>
                ) : (
                  <p className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <AlertTriangle aria-hidden className={a.tone === "danger" ? "text-destructive size-4" : "text-warning size-4"} />
                    {a.label}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </PageSection>
      ) : (
        <p className="text-muted-foreground text-sm">Nothing needs attention: no failed payments, jobs, emails or webhooks in the last day.</p>
      )}

      <PageSection title="Money" description="Recurring is the paid platform invoices of the last 30 days; free-of-charge workspaces count R0.">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="Recurring per month" value={formatRand(k.mrrCents)} href={adminRoutes.money} />
          <Tile label="Collected, last 30 days" value={formatRand(k.collected30dCents)} href={`${adminRoutes.money}#collections`} />
          <Tile label={`Failed payments, 7 days (${n(k.failedPayments7d.count)})`} value={formatRand(k.failedPayments7d.cents)} href={`${adminRoutes.payments}?status=FAILED`} tone={k.failedPayments7d.count ? "danger" : undefined} />
          <Tile label="Overdue platform invoices" value={formatRand(k.overdueCents)} href={`${adminRoutes.platformInvoices}?overdue=yes`} tone={k.overdueCents ? "warning" : undefined} />
        </div>
      </PageSection>

      <PageSection title="Workspaces" description={`${n(k.suspendedWorkspaces)} paused by Nexa.`}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {Object.keys(STATE_LABEL).map((s) => (
            <Tile key={s} label={STATE_LABEL[s]} value={n(k.workspacesByState[s] ?? 0)} href={`${adminRoutes.workspaces}?state=${s}`} tone={s === "PAST_DUE" && (k.workspacesByState[s] ?? 0) > 0 ? "warning" : undefined} />
          ))}
        </div>
      </PageSection>

      <PageSection title="Accounts" description={`${n(k.newAccounts7d)} new in the last 7 days.`}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {ACCOUNT_KINDS.map((kind) => (
            <Tile key={kind} label={`${KIND_LABEL[kind]}s`} value={n(k.accountsByKind[kind] ?? 0)} href={`${adminRoutes.accounts}?kind=${kind}`} />
          ))}
        </div>
      </PageSection>

      <PageSection title="Operations">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Tile label="Open support queries" value={n(k.openSupportQueries)} href={adminRoutes.supportQueue} tone={k.openSupportQueries ? "warning" : undefined} />
          <Tile label="New enquiries, 7 days" value={n(k.newEnquiries7d)} href={adminRoutes.enquiries} />
          <Tile label="Emails failed, 24 h" value={n(k.emailFailures24h)} href={`${adminRoutes.emails}?status=FAILED`} tone={k.emailFailures24h ? "danger" : undefined} />
          <Tile label="Jobs failed, 24 h" value={n(k.jobFailures24h)} href={`${adminRoutes.jobs}?ok=no`} tone={k.jobFailures24h ? "danger" : undefined} />
          <Tile label="Webhooks failed, 24 h" value={n(k.webhookFailures24h)} href={`${adminRoutes.webhooks}?status=FAILED`} tone={k.webhookFailures24h ? "danger" : undefined} />
          <Tile label="Payment events failed, 24 h" value={n(k.providerEventFailures24h)} href={`${adminRoutes.events}?status=FAILED`} tone={k.providerEventFailures24h ? "danger" : undefined} />
          <Tile label="AI cost today" value={usd(k.aiCostTodayMicroUsd ?? 0)} href={`${adminRoutes.aiUsage}?groupBy=day`} />
          <Tile label="At their AI spend cap" value={n(k.aiCapsReached ?? 0)} href={adminRoutes.aiUsage} tone={k.aiCapsReached ? "warning" : undefined} />
          <Tile label="Data requests due, 7 days" value={n((k.dataRequestsDueSoon ?? 0) + (k.dataRequestsOverdue ?? 0))} href={adminRoutes.dataRequests} tone={k.dataRequestsOverdue ? "danger" : k.dataRequestsDueSoon ? "warning" : undefined} />
        </div>
      </PageSection>
    </PageFrame>
  );
}
