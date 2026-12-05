/**
 * /dashboard/admin/accounts/[userId]?tab=: the account 360
 * (contracts/admin.md 3.1, adminGetAccount). Tabs: Profile, Memberships
 * and roles, Family links, Learning, Money, Security, Audit. Actions sit in
 * the header (account-actions.tsx) and on rows (account-row-actions.tsx).
 */

import Link from "next/link";
import { notFound } from "next/navigation";

import { AccountActions, type AccountSummary } from "@/components/admin/accounts/account-actions";
import { CreateDataRequest, PlaceLegalHold } from "@/components/admin/privacy/privacy-actions";
import { KIND_LABEL, MEMBERSHIP_ROLE_LABEL, STATUS_LABEL, STATUS_TONE, daysUntil } from "@/components/admin/accounts/account-labels";
import { MembershipActions, MoveLearner, RevokeSession, UnlinkGuardian } from "@/components/admin/accounts/account-row-actions";
import { AdminFrame } from "@/components/admin/admin-frame";
import { AuditTimeline, toAuditEntry } from "@/components/admin/audit-timeline";
import { MiniTable } from "@/components/admin/mini-table";
import { CopyId, JsonPane } from "@/components/admin/raw";
import { requireAdminPage } from "@/components/admin/require-admin";
import { ACCOUNT_TABS, ACCOUNT_TAB_LABEL, adminRoutes, pickTab } from "@/components/admin/routes";
import { PageSection } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PropertyList, PropertyRow } from "@/components/ui/property-list";
import { adminGetAccount } from "@/features/admin/console/account-queries";
import { formatRand } from "@/features/courses/lib/billing-ui";
import { accountDeletionsEnabled } from "@/features/users/deletion";
import { formatDate, formatDateTime, formatRelativeTime } from "@/lib/datetime";

export const metadata = { title: "Account · Nexa admin" };

type Account = Awaited<ReturnType<typeof adminGetAccount>>;

export default async function AdminAccountPage({ params, searchParams }: { params: Promise<{ userId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { userId } = await params;
  const { viewer, ctx, perms } = await requireAdminPage(adminRoutes.account(userId));
  const tab = pickTab(ACCOUNT_TABS, (await searchParams).tab);

  let acc: Account;
  try {
    acc = await adminGetAccount({ userId });
  } catch {
    notFound();
  }
  const u = acc.user;
  const now = Date.now();
  const summary: AccountSummary = {
    id: u.id,
    name: u.name,
    email: u.email,
    username: u.username,
    emailIsPlaceholder: u.emailIsPlaceholder,
    confirmToken: u.confirmToken,
    status: u.status,
    platformRole: u.platformRole,
    legacyRole: u.legacyRole,
    emailVerified: u.emailVerified,
    twoFactorEnabled: u.twoFactorEnabled,
    sessions: acc.sessions.length,
    deletionDueAt: u.deletionDueAt,
    suspendedUntil: u.suspendedUntil,
    lockedUntil: u.lockedUntil,
    isSelf: u.id === viewer.user.id,
    soleOwnerOf: acc.memberships.filter((m) => m.soleOwner).map((m) => m.workspace.name),
  };

  return (
    <AdminFrame
      section="accounts"
      type="record"
      crumbs={[{ label: u.name }]}
      eyebrow={u.kinds.length ? u.kinds.map((k) => KIND_LABEL[k]).join(" · ") : "Account"}
      title={u.name}
      status={<StatusChip tone={STATUS_TONE[u.status]}>{STATUS_LABEL[u.status]}</StatusChip>}
      actions={
        <span className="flex flex-wrap gap-2">
          {perms.delete && u.status !== "deleted" ? <CreateDataRequest person={{ id: u.id, name: u.name, email: u.email }} /> : null}
          {perms.staff && u.status !== "deleted" && acc.legalHolds.length === 0 ? <PlaceLegalHold target={{ userId: u.id, name: u.name }} /> : null}
          <AccountActions a={summary} perms={perms} deletionsOn={accountDeletionsEnabled()} />
        </span>
      }
      description={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>{u.emailIsPlaceholder ? `@${u.username ?? "no email"} (no email)` : u.email}</span>
          <CopyId id={u.id} label="user id" />
        </span>
      }
      tabs={ACCOUNT_TABS.map((t) => ({ label: ACCOUNT_TAB_LABEL[t], href: adminRoutes.account(u.id, t) }))}
      currentTab={adminRoutes.account(u.id, tab)}
    >
      {u.mergedIntoUserId ? (
        <p role="status" className="bg-muted rounded-md border px-3 py-2 text-sm">
          This account was merged into <Link className="font-medium hover:underline" href={adminRoutes.account(u.mergedIntoUserId)}>another account</Link>. Its records live there now.
        </p>
      ) : null}
      {acc.legalHolds.map((h) => (
        <p key={h.id} role="status" className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm">
          Legal hold since {formatDate(h.createdAt, ctx)}: &ldquo;{h.reason}&rdquo;. It can&apos;t be deleted or merged.{" "}
          <Link className="font-medium underline underline-offset-2" href={`${adminRoutes.legalHolds}?userId=${u.id}`}>Legal holds</Link>
        </p>
      ))}
      {u.lockedUntil ? (
        <p role="status" className="border-warning/40 bg-warning/10 rounded-md border px-3 py-2 text-sm">
          Sign-in is locked until {formatDateTime(u.lockedUntil, ctx)}, by an admin or after too many failed sign-ins.{" "}
          <Link className="font-medium underline underline-offset-2" href={`${adminRoutes.safety}?userId=${u.id}`}>Their sign-ins</Link>
        </p>
      ) : null}
      {u.suspension ? (
        <p role="status" className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm">
          Suspended {formatDate(u.suspension.at, ctx)} by {u.suspension.by.name}
          {u.suspension.until ? `, until ${formatDate(u.suspension.until, ctx)}` : ""}: &ldquo;{u.suspension.reason}&rdquo;
        </p>
      ) : null}
      {u.deletion ? (
        <p role="status" className="border-warning/40 bg-warning/10 rounded-md border px-3 py-2 text-sm">
          Deletion requested {formatDate(u.deletion.requestedAt, ctx)}. The account is anonymised on {formatDate(u.deletion.dueAt, ctx)} ({Math.max(daysUntil(u.deletion.dueAt, now), 0)} days) unless cancelled.
        </p>
      ) : null}

      {tab === "profile" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <PageSection title="Profile">
            <PropertyList>
              <PropertyRow label="Name">{u.name}</PropertyRow>
              <PropertyRow label="Email">{u.emailIsPlaceholder ? <span className="text-muted-foreground">none (placeholder address)</span> : u.email}</PropertyRow>
              <PropertyRow label="Username">{u.username ?? "—"}</PropertyRow>
              <PropertyRow label="Is">{u.kinds.map((k) => <Badge key={k} variant="secondary" className="mr-1">{KIND_LABEL[k]}</Badge>)}</PropertyRow>
              <PropertyRow label="Platform role"><code>{u.platformRole}</code></PropertyRow>
              <PropertyRow label="Legacy role"><code>{u.legacyRole}</code></PropertyRow>
              <PropertyRow label="Role chosen">{u.roleUnconfirmed ? "Not yet (welcome page)" : "Yes"}</PropertyRow>
              <PropertyRow label="Made by">
                {u.managedByWorkspace ? <Link className="hover:underline" href={adminRoutes.workspace(u.managedByWorkspace.id)}>{u.managedByWorkspace.name}</Link> : "Themselves"}
              </PropertyRow>
              <PropertyRow label="Created">{formatDateTime(u.createdAt, ctx)}</PropertyRow>
              <PropertyRow label="Last sign-in">{u.lastSignInAt ? `${formatDateTime(u.lastSignInAt, ctx)} (${formatRelativeTime(u.lastSignInAt, now, ctx)})` : "Never"}</PropertyRow>
              {u.deletedAt ? <PropertyRow label="Deleted">{formatDateTime(u.deletedAt, ctx)}</PropertyRow> : null}
            </PropertyList>
          </PageSection>
          <PageSection title="Where they are">
            <MiniTable
              label="Workspaces"
              headers={["Workspace", "As"]}
              empty="In no workspace."
              rows={u.workspaces.map((w) => ({
                key: `${w.id}-${w.as}`,
                cells: [<Link key="w" className="hover:underline" href={adminRoutes.workspace(w.id)}>{w.name}</Link>, w.as === "learner" ? "Student" : w.role ? MEMBERSHIP_ROLE_LABEL[w.role] : "Member"],
              }))}
            />
            <JsonPane value={acc} title="Everything on this page" />
          </PageSection>
        </div>
      ) : null}

      {tab === "memberships" ? (
        <>
          <PageSection title="Staff memberships" description="Roles in each workspace. Owners can't be removed until someone else owns it.">
            <MiniTable
              label="Memberships"
              headers={["Workspace", "Role", "Preset or custom role", "Teams", "Status", "Joined", ""]}
              empty="Not staff anywhere."
              rows={acc.memberships.map((m) => ({
                key: m.id,
                muted: m.status !== "ACTIVE",
                cells: [
                  <span key="w">
                    <Link className="hover:underline" href={adminRoutes.workspace(m.workspace.id)}>{m.workspace.name}</Link>
                    {m.workspace.suspended ? <Badge variant="destructive" className="ml-1">paused</Badge> : null}
                  </span>,
                  MEMBERSHIP_ROLE_LABEL[m.role],
                  m.customRole?.name ?? m.presetRole ?? "—",
                  m.teams.length ? m.teams.map((t) => `${t.name}${t.isLead ? " (lead)" : ""}`).join(", ") : "—",
                  m.status === "ACTIVE" ? "Active" : "Paused",
                  formatDate(m.joinedAt, ctx),
                  <MembershipActions
                    key="a"
                    m={{ id: m.id, role: m.role, status: m.status, workspace: { id: m.workspace.id, name: m.workspace.name, confirmToken: m.workspace.confirmToken } }}
                    person={{ id: u.id, name: u.name }}
                    canChange={perms.accounts}
                    canTransfer={perms.merge}
                  />,
                ],
              }))}
            />
          </PageSection>
          <PageSection title="Student places" description="Where they learn. Moving closes their classes in the old workspace.">
            <MiniTable
              label="Learner rows"
              headers={["Workspace", "Status", "Under 18", "Parent sees fees", "Courses", ""]}
              empty="Not a student anywhere."
              rows={acc.learners.map((l) => ({
                key: l.id,
                cells: [
                  <Link key="w" className="hover:underline" href={adminRoutes.workspace(l.workspace.id)}>{l.workspace.name}</Link>,
                  l.status.toLowerCase(),
                  l.isMinor ? "Yes" : "No",
                  l.paymentVisible ? "Yes" : "No",
                  l.enrolments.length,
                  <MoveLearner key="m" learnerId={l.id} from={l.workspace.name} person={{ name: u.name, confirmToken: u.confirmToken }} canMove={perms.merge} />,
                ],
              }))}
            />
          </PageSection>
        </>
      ) : null}

      {tab === "family" ? (
        <PageSection title="Family links" description="Parents see their children's marks, fees and messages. Link a new one from Actions.">
          <MiniTable
            label="Parent links"
            headers={["They are", "Of", "Relationship", "Status", "Since", ""]}
            empty="No parent or child linked."
            rows={acc.guardianships.map((g) => ({
              key: g.id,
              cells: [
                g.as === "guardian" ? "Parent" : "Child",
                <span key="o">
                  <Link className="hover:underline" href={adminRoutes.account(g.other.id)}>{g.other.name}</Link>
                  <span className="text-muted-foreground block text-xs">{g.other.email}</span>
                </span>,
                g.relationship.toLowerCase(),
                g.status.toLowerCase(),
                formatDate(g.createdAt, ctx),
                <UnlinkGuardian key="u" guardianshipId={g.id} label={g.as === "guardian" ? `${u.name} → ${g.other.name}` : `${g.other.name} → ${u.name}`} />,
              ],
            }))}
          />
        </PageSection>
      ) : null}

      {tab === "learning" ? (
        <PageSection title="Courses" description="Every enrolment, in every workspace.">
          <MiniTable
            label="Enrolments"
            headers={["Course", "Workspace", "Status", "Started"]}
            empty="No enrolments."
            rows={acc.learners.flatMap((l) =>
              l.enrolments.map((e) => ({
                key: e.id,
                muted: e.status !== "ACTIVE",
                cells: [e.courseTitle, l.workspace.name, e.status.toLowerCase(), formatDate(e.startedAt, ctx)],
              })),
            )}
          />
        </PageSection>
      ) : null}

      {tab === "money" ? (
        <>
          <PageSection title="Fee invoices" description="As the student, or as the one who pays.">
            <MiniTable
              label="Fee invoices"
              headers={["Number", "As", "Status", "Due", "Paid", "Total"]}
              align={[undefined, undefined, undefined, undefined, undefined, "right"]}
              empty="No fee invoices."
              rows={acc.money.feeInvoices.map((i) => ({
                key: i.id,
                cells: [
                  <CopyId key="n" id={i.number} label="invoice number" />,
                  i.as === "payer" ? "Payer" : "Student",
                  i.status.toLowerCase(),
                  formatDate(i.dueAt, ctx),
                  i.paidAt ? formatDate(i.paidAt, ctx) : "—",
                  formatRand(i.totalCents),
                ],
              }))}
            />
          </PageSection>
          <PageSection title="Payments">
            <MiniTable
              label="Payments"
              headers={["Reference", "For", "Status", "Created", "Amount"]}
              align={[undefined, undefined, undefined, undefined, "right"]}
              empty="No payments."
              rows={acc.money.payments.map((p) => ({
                key: p.id,
                cells: [
                  <CopyId key="r" id={p.reference} label="payment reference" />,
                  p.purpose.toLowerCase().replace(/_/g, " "),
                  p.status.toLowerCase(),
                  formatDate(p.createdAt, ctx),
                  formatRand(p.amountCents),
                ],
              }))}
            />
          </PageSection>
          <div className="grid gap-6 lg:grid-cols-3">
            <PageSection title="Workspaces they own">
              <MiniTable
                label="Owned workspaces"
                headers={["Workspace", "Billing", "Open"]}
                align={[undefined, undefined, "right"]}
                empty="Owns none."
                rows={acc.money.ownedWorkspaces.map((w) => ({
                  key: w.id,
                  cells: [<Link key="w" className="hover:underline" href={adminRoutes.workspace(w.id, "billing")}>{w.name}</Link>, w.billingState.toLowerCase().replace(/_/g, " "), formatRand(w.openPlatformInvoiceCents)],
                }))}
              />
            </PageSection>
            <PageSection title="AI credits">
              <MiniTable label="AI credits" headers={["Workspace", "Pool", "Balance"]} align={[undefined, undefined, "right"]} empty="None." rows={acc.money.aiCredits.map((c) => ({ key: `${c.workspaceId}-${c.pool}`, cells: [<CopyId key="w" id={c.workspaceId} label="workspace id" />, c.pool, c.balance] }))} />
            </PageSection>
            <PageSection title="Lesson credits">
              <MiniTable label="Lesson credits" headers={["Workspace", "Balance"]} align={[undefined, "right"]} empty="None." rows={acc.money.lessonCredits.map((c) => ({ key: c.learnerId, cells: [<CopyId key="w" id={c.workspaceId} label="workspace id" />, c.balance] }))} />
            </PageSection>
          </div>
        </>
      ) : null}

      {tab === "security" ? (
        <>
          <PageSection title="Sign-in">
            <PropertyList>
              <PropertyRow label="Password">{acc.security.hasPassword ? "Set" : "None"}{u.mustChangePassword ? " · must change at next sign-in" : ""}</PropertyRow>
              <PropertyRow label="Sign-in methods">{acc.security.providers.length ? acc.security.providers.join(", ") : "—"}</PropertyRow>
              <PropertyRow label="Two-factor">{acc.security.twoFactorEnabled ? `On (${acc.security.twoFactorRows} ${acc.security.twoFactorRows === 1 ? "device" : "devices"})` : "Off"}</PropertyRow>
              <PropertyRow label="Email verified">{u.emailVerified ? "Yes" : "No"}</PropertyRow>
            </PropertyList>
          </PageSection>
          <PageSection title="Sessions" description="Signed-in devices. Viewing-as sessions show the admin who started them.">
            <MiniTable
              label="Sessions"
              headers={["Started", "Ends", "Address", "Device", "Viewing as", ""]}
              empty="Not signed in anywhere."
              rows={acc.sessions.map((s) => ({
                key: s.id,
                cells: [
                  formatDateTime(s.createdAt, ctx),
                  formatDateTime(s.expiresAt, ctx),
                  <code key="ip" className="text-xs">{s.ipAddress ?? "—"}</code>,
                  <span key="ua" className="block max-w-72 truncate text-xs" title={s.userAgent ?? undefined}>{s.userAgent ?? "—"}</span>,
                  s.impersonatedBy ? <Link key="i" className="hover:underline" href={adminRoutes.account(s.impersonatedBy.id)}>{s.impersonatedBy.name}</Link> : "—",
                  <RevokeSession key="r" userId={u.id} sessionId={s.id} label={formatDateTime(s.createdAt, ctx)} />,
                ],
              }))}
            />
          </PageSection>
        </>
      ) : null}

      {tab === "audit" ? (
        <PageSection
          title="Audit"
          description="The newest 50 changes this account made, had made to it, or made while someone viewed as them."
          actions={
            <Button asChild variant="outline" size="sm">
              <Link href={adminRoutes.audit({ targetId: u.id })}>Open in the audit log</Link>
            </Button>
          }
        >
          <AuditTimeline entries={acc.audit.map(toAuditEntry)} ctx={ctx} showTarget />
        </PageSection>
      ) : null}

      <p className="text-muted-foreground text-xs">
        <Link className="hover:underline" href={`${adminRoutes.account(u.id)}/merge`}>
          Merge another account into this one…
        </Link>
      </p>
    </AdminFrame>
  );
}
