/**
 * CSV export for every admin console list (docs/revamp/contracts/admin.md 1,
 * "CSV"). GET /api/admin/export/<kind>?<the list's filters>. Needs
 * admin.console; writes one admin.export audit row. At most CSV_MAX_ROWS rows.
 */

import { NextResponse, type NextRequest } from "next/server";

import { queryAuditFor, searchUsersFor, searchWorkspacesFor } from "@/features/admin/console/account-queries";
import { agingFor, listReconciliationItemsFor, revenueFor } from "@/features/admin/console/books-queries";
import { audit, requireAdmin } from "@/features/admin/console/client";
import { dataRequestsFor, supportQueueFor } from "@/features/admin/console/privacy-queries";
import { authEventsFor } from "@/features/admin/console/safety-queries";
import { aiUsageFor } from "@/features/admin/console/usage-queries";
import { AdminError, CSV_MAX_ROWS, toCsv } from "@/features/admin/console/core";
import {
  collectionsFor, dunningQueueFor, failedPaymentsFor, listFeeInvoicesFor, listPaymentsFor, listPlatformInvoicesFor, listProviderEventsFor, listRedemptionsFor,
  listRefundsFor, mrrFor, payoutAccountsFor, reconcileFor, searchDiscountCodesFor,
} from "@/features/admin/console/money-queries";
import { listEmailsFor, listJobRunsFor, listWebhookDeliveriesFor } from "@/features/admin/console/ops-queries";
import { prisma } from "@/lib/db";
import { ViewerError } from "@/lib/viewer";

export const dynamic = "force-dynamic";

const max = { max: CSV_MAX_ROWS };
/* eslint-disable @typescript-eslint/no-explicit-any -- filters come from the URL; each query reads only the keys it knows */
type Filters = Record<string, any>;

const EXPORTS: Record<string, (f: Filters) => Promise<unknown>> = {
  users: (f) => searchUsersFor(f, max),
  workspaces: (f) => searchWorkspacesFor(f, max),
  audit: (f) => queryAuditFor(f, max),
  "discount-codes": (f) => searchDiscountCodesFor(f, max),
  redemptions: (f) => listRedemptionsFor(f, max),
  "platform-invoices": (f) => listPlatformInvoicesFor(f, max),
  dunning: (f) => dunningQueueFor(f, max),
  "fee-invoices": (f) => listFeeInvoicesFor(f, max),
  payments: (f) => listPaymentsFor(f, max),
  "failed-payments": (f) => failedPaymentsFor(f, max),
  refunds: (f) => listRefundsFor(f, max),
  payouts: (f) => payoutAccountsFor(f, CSV_MAX_ROWS),
  reconciliation: (f) => reconcileFor(f, max),
  mrr: (f) => mrrFor(Number(f.months) || 12).then((r) => r.series),
  collections: (f) => collectionsFor(f),
  "provider-events": (f) => listProviderEventsFor(f, max),
  emails: (f) => listEmailsFor(f, max),
  "job-runs": (f) => listJobRunsFor({ ...f, ok: f.ok === undefined ? undefined : f.ok === "true" }, max),
  "webhook-deliveries": (f) => listWebhookDeliveriesFor(f, max),
  "reconciliation-items": (f) => listReconciliationItemsFor(f, max),
  revenue: (f) => revenueFor({ months: Number(f.months) || 12 }),
  aging: (f) => agingFor({ kind: f.kind, asOf: f.asOf }).then((r) => r.rows),
  "ai-usage": (f) => aiUsageFor({ from: f.from, to: f.to, groupBy: f.groupBy, workspaceId: f.workspaceId }),
  "auth-events": (f) => authEventsFor(f, max),
  "data-requests": (f) => dataRequestsFor(f, max),
  support: (f) => supportQueueFor(f, max),
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Filters that are booleans in the list queries; the URL sends "true" or "false". */
const BOOLS = new Set(["onlyMismatches", "overdue", "suspended", "held", "active", "neverSignedIn", "emailVerified", "twoFactor"]);
/** Filters that are arrays for these kinds; the URL sends one value or several, comma-separated. */
const LISTS: Record<string, ReadonlySet<string>> = {
  "platform-invoices": new Set(["status"]),
  "fee-invoices": new Set(["status"]),
};

/** Flattens one level: nested objects become `parent.child` columns; arrays become JSON. */
function flatten(row: Record<string, unknown>, prefix = ""): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && !prefix) Object.assign(out, flatten(v as Record<string, unknown>, key));
    else out[key] = v instanceof Date ? v.toISOString() : v && typeof v === "object" ? JSON.stringify(v) : v;
  }
  return out;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  let admin;
  try {
    admin = await requireAdmin();
  } catch (e) {
    if (e instanceof ViewerError) return NextResponse.json({ error: "Not allowed" }, { status: e.code === "UNAUTHENTICATED" ? 401 : 403 });
    // IP range or an old or idle admin session (contracts/admin.md 8.2).
    if (e instanceof AdminError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.code === "REAUTH_REQUIRED" ? 401 : 403 });
    throw e;
  }
  const run = EXPORTS[kind];
  if (!run) return NextResponse.json({ error: `Unknown export: ${kind}` }, { status: 404 });

  const filters: Record<string, unknown> = {};
  for (const [k, v] of req.nextUrl.searchParams) {
    if (k === "cursor" || k === "limit") continue;
    if (BOOLS.has(k)) filters[k] = v === "true";
    else if (LISTS[kind]?.has(k)) filters[k] = v.split(",").map((x) => x.trim()).filter(Boolean);
    else filters[k] = v;
  }
  let result: unknown;
  try {
    result = await run(filters);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message.slice(0, 300) }, { status: 400 });
  }
  const raw = (Array.isArray(result) ? result : ((result as { rows?: unknown[]; items?: unknown[] }).rows ?? (result as { items?: unknown[] }).items ?? [])) as Record<string, unknown>[];
  const rows = raw.slice(0, CSV_MAX_ROWS).map((r) => flatten(r));
  const headers = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const csv = toCsv(headers, rows.map((r) => headers.map((h) => r[h] ?? "")));

  await prisma.$transaction((tx) => audit(tx, admin, { action: "admin.export", targetType: "Export", targetId: kind, reason: "CSV export", extra: { filters, rows: rows.length } }));
  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="nexa-${kind}-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
