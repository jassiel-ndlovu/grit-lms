/**
 * /dashboard/admin/accounts: every account on Nexa (contracts/admin.md 3.1,
 * adminSearchUsers). Filters live in the URL; bulk actions and CSV in the
 * table; "New account" in the header. Replaces /dashboard/manage-users.
 */

import Link from "next/link";
import { ShieldCheck, ShieldOff } from "lucide-react";

import { AccountsTable } from "@/components/admin/accounts/accounts-table";
import {
  ACCOUNT_FILTERS,
  ACCOUNT_KINDS,
  ACCOUNT_SORTS,
  ACCOUNT_STATUSES,
  KIND_LABEL,
  MEMBERSHIP_ROLES,
  MEMBERSHIP_ROLE_LABEL,
  SORT_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  accountQueryInput,
  exportHref,
} from "@/components/admin/accounts/account-labels";
import { CreateAccountDialog } from "@/components/admin/accounts/create-account-dialog";
import { AdminFrame } from "@/components/admin/admin-frame";
import type { AdminColumn, AdminRow } from "@/components/admin/admin-table";
import { FilterBar } from "@/components/admin/filter-bar";
import { CopyId } from "@/components/admin/raw";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { readFilters, withFilters, type RawParams } from "@/components/admin/url-state";
import { StatusChip } from "@/components/shell/status-chip";
import { Badge } from "@/components/ui/badge";
import { adminSearchUsers } from "@/features/admin/console/account-queries";
import { formatDate, formatRelativeTime } from "@/lib/datetime";

export const metadata = { title: "Accounts · Nexa admin" };

const COLUMNS: AdminColumn[] = [
  { header: "Name" },
  { header: "Is" },
  { header: "Status" },
  { header: "Workspaces", hideBelow: "lg" },
  { header: "Security", hideBelow: "md" },
  { header: "Created", hideBelow: "md" },
  { header: "Last sign-in", hideBelow: "sm" },
  { header: "Id", hideBelow: "lg" },
];
const CSV = ["id", "name", "email", "username", "kinds", "status", "platformRole", "legacyRole", "emailVerified", "twoFactor", "workspaces", "createdAt", "lastSignInAt"];

export default async function AdminAccountsPage({ searchParams }: { searchParams: Promise<RawParams> }) {
  const { ctx, perms } = await requireAdminPage(adminRoutes.accounts);
  const f = readFilters(await searchParams, ACCOUNT_FILTERS);
  const page = await adminSearchUsers(accountQueryInput(f));
  const now = Date.now();

  const rows: AdminRow[] = page.rows.map((u) => ({
    id: u.id,
    href: adminRoutes.account(u.id),
    tone: u.status === "deleted" ? "muted" : u.status === "suspended" ? "danger" : undefined,
    cells: [
      <div key="n" className="min-w-0">
        <Link href={adminRoutes.account(u.id)} className="font-medium hover:underline">
          {u.name}
        </Link>
        <p className="text-muted-foreground truncate text-xs">{u.emailIsPlaceholder ? `@${u.username ?? "no email"}` : u.email}</p>
      </div>,
      <div key="k" className="flex flex-wrap gap-1">
        {u.kinds.length ? u.kinds.map((k) => <Badge key={k} variant={k === "admin" ? "destructive" : "secondary"}>{KIND_LABEL[k]}</Badge>) : <span className="text-muted-foreground text-xs">No role yet</span>}
      </div>,
      <StatusChip key="s" tone={STATUS_TONE[u.status]}>
        {STATUS_LABEL[u.status]}
      </StatusChip>,
      <span key="w" className="text-xs">
        {u.workspaces.slice(0, 2).map((w, i) => (
          <span key={w.id}>
            {i > 0 ? ", " : ""}
            <Link href={adminRoutes.workspace(w.id)} className="hover:underline">
              {w.name}
            </Link>
          </span>
        ))}
        {u.workspaces.length > 2 ? <span className="text-muted-foreground"> +{u.workspaces.length - 2}</span> : null}
      </span>,
      <span key="sec" className="flex items-center gap-1 text-xs" title={u.twoFactorEnabled ? "Two-factor on" : "Two-factor off"}>
        {u.twoFactorEnabled ? <ShieldCheck aria-label="Two-factor on" className="text-success size-4" /> : <ShieldOff aria-label="Two-factor off" className="text-muted-foreground size-4" />}
        {u.emailVerified ? null : <span className="text-muted-foreground">unverified</span>}
      </span>,
      <span key="c" className="text-xs tabular-nums">{formatDate(u.createdAt, ctx)}</span>,
      <span key="l" className="text-xs">{u.lastSignInAt ? formatRelativeTime(u.lastSignInAt, now, ctx) : <span className="text-muted-foreground">Never</span>}</span>,
      <CopyId key="id" id={u.id} label="user id" />,
    ],
    csv: [
      u.id, u.name, u.emailIsPlaceholder ? "" : u.email, u.username, u.kinds.join(" "), u.status, u.platformRole, u.legacyRole,
      u.emailVerified, u.twoFactorEnabled, u.workspaces.map((w) => w.name).join("; "), u.createdAt, u.lastSignInAt,
    ],
  }));
  const who = page.rows.map((u) => ({ id: u.id, label: `${u.name} (${u.emailIsPlaceholder ? u.username ?? u.id : u.email})`, status: STATUS_LABEL[u.status].toLowerCase() }));

  return (
    <AdminFrame
      section="accounts"
      title="Accounts"
      description="Every person on Nexa: students, parents, tutors, organisation staff and Nexa admins. Open one to see everything about it and to act on it."
      actions={perms.accounts ? <CreateAccountDialog canOverride={perms.staff} /> : null}
    >
      <FilterBar
        searchLabel="Name, email, username or user id"
        selects={[
          { key: "kind", label: "Is", options: ACCOUNT_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] })) },
          { key: "status", label: "Status", options: ACCOUNT_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })) },
          { key: "membershipRole", label: "Workspace role", options: MEMBERSHIP_ROLES.map((r) => ({ value: r, label: MEMBERSHIP_ROLE_LABEL[r] })) },
          { key: "twoFactor", label: "Two-factor", options: [{ value: "yes", label: "On" }, { value: "no", label: "Off" }] },
          { key: "neverSignedIn", label: "Signed in", options: [{ value: "yes", label: "Never" }, { value: "no", label: "At least once" }] },
          { key: "sort", label: "Sort", options: ACCOUNT_SORTS.map((s) => ({ value: s, label: SORT_LABEL[s] })) },
        ]}
        dates={[
          { key: "createdFrom", label: "Created from" },
          { key: "createdTo", label: "Created to" },
        ]}
      />
      {f.workspaceId ? (
        <p className="text-sm">
          In workspace <CopyId id={f.workspaceId} label="workspace id" />.{" "}
          <Link className="font-medium hover:underline" href={withFilters(adminRoutes.accounts, f, { workspaceId: undefined })}>
            Show every workspace
          </Link>
        </p>
      ) : null}
      <AccountsTable
        columns={COLUMNS}
        rows={rows}
        csvHeaders={CSV}
        who={who}
        olderHref={page.nextCursor ? withFilters(adminRoutes.accounts, f, { cursor: page.nextCursor }) : null}
        newestHref={f.cursor ? withFilters(adminRoutes.accounts, f, { cursor: undefined }) : null}
        exportHref={exportHref("users", f)}
        canAct={perms.accounts}
      />
    </AdminFrame>
  );
}
