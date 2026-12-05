/**
 * The admin home's "Needs attention" list, from the KPIs. Pure
 * (scripts/check-admin-ui.ts). `PlatformKpis` is the shape B asked A's
 * adminPlatformKpis for (contracts/admin.md Draft 1.1).
 */

import { adminRoutes } from "./routes";

export interface PlatformKpis {
  accountsByKind: Partial<Record<string, number>>;
  newAccounts7d: number;
  workspacesByState: Partial<Record<string, number>>;
  suspendedWorkspaces: number;
  mrrCents: number;
  collected30dCents: number;
  failedPayments7d: { count: number; cents: number };
  overdueCents: number;
  openSupportQueries: number;
  newEnquiries7d: number;
  emailFailures24h: number;
  jobFailures24h: number;
  webhookFailures24h: number;
  providerEventFailures24h: number;
  /** Today's AI cost in micro-USD (admin.md 8.11a). */
  aiCostTodayMicroUsd?: number;
  /** Workspaces at their AI spend cap. */
  aiCapsReached?: number;
  /** Open data requests due within 7 days, and past due (admin.md 8.14a). */
  dataRequestsDueSoon?: number;
  dataRequestsOverdue?: number;
}

export interface AttentionItem {
  key: string;
  label: string;
  /** Null when no screen lists it. */
  href: string | null;
  tone: "danger" | "warning";
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Most urgent first; nothing for a zero. */
export function attentionItems(k: PlatformKpis, more: { pendingApprovals?: number } = {}): AttentionItem[] {
  const out: AttentionItem[] = [];
  // Other admins' requests waiting for a second admin (admin.md 8.2a); they expire.
  if (more.pendingApprovals) out.push({ key: "approvals", tone: "warning", label: `${plural(more.pendingApprovals, "request waits", "requests wait")} for your approval`, href: adminRoutes.approvals });
  // The law gives 30 days to answer a data request.
  if (k.dataRequestsOverdue) out.push({ key: "dr-late", tone: "danger", label: `${plural(k.dataRequestsOverdue, "data request is", "data requests are")} past the 30-day limit`, href: `${adminRoutes.dataRequests}?overdue=yes` });
  if (k.dataRequestsDueSoon) out.push({ key: "dr-soon", tone: "warning", label: `${plural(k.dataRequestsDueSoon, "data request is", "data requests are")} due within 7 days`, href: adminRoutes.dataRequests });
  if (k.failedPayments7d.count) out.push({ key: "payments", tone: "danger", label: `${plural(k.failedPayments7d.count, "payment", "payments")} failed in the last 7 days`, href: `${adminRoutes.payments}?status=FAILED` });
  if (k.providerEventFailures24h) out.push({ key: "events", tone: "danger", label: `${plural(k.providerEventFailures24h, "payment event", "payment events")} failed to process today`, href: `${adminRoutes.events}?status=FAILED` });
  if (k.jobFailures24h) out.push({ key: "jobs", tone: "danger", label: `${plural(k.jobFailures24h, "scheduled job", "scheduled jobs")} failed today`, href: `${adminRoutes.jobs}?ok=no` });
  if (k.emailFailures24h) out.push({ key: "email", tone: "danger", label: `${plural(k.emailFailures24h, "email", "emails")} failed to send today`, href: `${adminRoutes.emails}?status=FAILED` });
  if (k.webhookFailures24h) out.push({ key: "webhooks", tone: "warning", label: `${plural(k.webhookFailures24h, "webhook delivery", "webhook deliveries")} failed today`, href: `${adminRoutes.webhooks}?status=FAILED` });
  if (k.aiCapsReached) out.push({ key: "aicaps", tone: "warning", label: `${plural(k.aiCapsReached, "workspace has", "workspaces have")} reached its AI spend cap`, href: adminRoutes.aiUsage });
  const pastDue = k.workspacesByState.PAST_DUE ?? 0;
  if (pastDue) out.push({ key: "pastdue", tone: "warning", label: `${plural(pastDue, "workspace is", "workspaces are")} past due`, href: `${adminRoutes.workspaces}?state=PAST_DUE` });
  if (k.openSupportQueries) out.push({ key: "support", tone: "warning", label: `${plural(k.openSupportQueries, "support query is", "support queries are")} open`, href: adminRoutes.support });
  return out;
}
