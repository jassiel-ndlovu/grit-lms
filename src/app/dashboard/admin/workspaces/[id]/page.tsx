/**
 * /dashboard/admin/workspaces/[id]?tab=: one workspace (contracts/admin.md
 * Draft 1.1, adminGetWorkspace). Tabs: Overview, Members, Courses, Billing
 * (the existing trial, comp, tier and credit tools), Payouts, Usage and
 * caps, AI credits, Audit.
 */

import Link from "next/link";
import { notFound } from "next/navigation";

import { MEMBERSHIP_ROLE_LABEL } from "@/components/admin/accounts/account-labels";
import { AdminFrame } from "@/components/admin/admin-frame";
import { AuditTimeline, toAuditEntry } from "@/components/admin/audit-timeline";
import { MiniTable } from "@/components/admin/mini-table";
import { CopyId, JsonPane } from "@/components/admin/raw";
import { PlaceLegalHold } from "@/components/admin/privacy/privacy-actions";
import { requireAdminPage } from "@/components/admin/require-admin";
import { WORKSPACE_TABS, WORKSPACE_TAB_LABEL, adminRoutes, pickTab } from "@/components/admin/routes";
import { KIND_WS_LABEL, stateLabel, stateTone } from "@/components/admin/workspaces/workspace-labels";
import { WorkspacePause } from "@/components/admin/workspaces/workspace-pause";
import { PageSection } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PropertyList, PropertyRow } from "@/components/ui/property-list";
import { adminGetWorkspace } from "@/features/admin/console/account-queries";
import { EditWorkspaceTaxDetails } from "@/components/admin/money/books-actions";
import { SetUsageCap } from "@/components/admin/money/code-actions";
import { CreatePlatformInvoice } from "@/components/admin/money/invoice-actions";
import { capWords, METER_LABEL, METERS } from "@/components/admin/money/invoice-labels";
import { Day } from "@/components/admin/money/money-bits";
import { WorkspaceDetail } from "@/features/courses/components/admin-billing-detail";
import { WorkspaceActions } from "@/features/courses/components/admin-workspace-actions";
import { formatRand, type BillingState } from "@/features/courses/lib/billing-ui";
import { isBillingEnabled } from "@/features/billing/errors";
import { formatDate, formatDateTime } from "@/lib/datetime";

export const metadata = { title: "Workspace · Nexa admin" };

type Ws = Awaited<ReturnType<typeof adminGetWorkspace>>;

export default async function AdminWorkspacePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { id } = await params;
  const { ctx, perms } = await requireAdminPage(adminRoutes.workspace(id));
  const tab = pickTab(WORKSPACE_TABS, (await searchParams).tab);
  let ws: Ws;
  try {
    ws = await adminGetWorkspace({ workspaceId: id });
  } catch {
    notFound();
  }
  const w = ws.workspace;
  const billingOn = isBillingEnabled();
  const students = ws.courses.reduce((n, c) => n + c.activeStudents, 0);

  return (
    <AdminFrame
      section="workspaces"
      type="record"
      crumbs={[{ label: w.name }]}
      eyebrow={KIND_WS_LABEL[w.kind]}
      title={w.name}
      status={<StatusChip tone={w.suspended ? "danger" : stateTone(w.billingState)}>{w.suspended ? "Paused" : stateLabel(w.billingState)}</StatusChip>}
      description={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-mono">{w.slug}</span>
          <CopyId id={w.id} label="workspace id" />
        </span>
      }
      actions={
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href={`${adminRoutes.accounts}?workspaceId=${w.id}`}>People</Link>
          </Button>
          {perms.staff && ws.legalHolds.length === 0 ? <PlaceLegalHold target={{ workspaceId: w.id, name: w.name }} /> : null}
          {perms.accounts ? <WorkspacePause workspace={{ id: w.id, name: w.name, paused: Boolean(w.suspended), members: ws.members.length }} /> : null}
          {billingOn && perms.money ? <WorkspaceActions workspace={{ workspaceId: w.id, name: w.name, state: w.billingState as BillingState }} /> : null}
        </div>
      }
      tabs={WORKSPACE_TABS.map((t) => ({ label: WORKSPACE_TAB_LABEL[t], href: adminRoutes.workspace(w.id, t) }))}
      currentTab={adminRoutes.workspace(w.id, tab)}
    >
      {ws.legalHolds.map((h) => (
        <p key={h.id} role="status" className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm">
          Legal hold since {formatDate(h.createdAt, ctx)}: &ldquo;{h.reason}&rdquo;. Retention rules skip this workspace&apos;s records.{" "}
          <Link className="font-medium underline underline-offset-2" href={`${adminRoutes.legalHolds}?workspaceId=${w.id}`}>Legal holds</Link>
        </p>
      ))}
      {w.suspended ? (
        <p role="status" className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm">
          Paused {formatDate(w.suspended.at, ctx)} by {w.suspended.by.name}: &ldquo;{w.suspended.reason}&rdquo;. Everyone in it can see but not change anything; card payments, API keys, webhooks and renewals are off.
        </p>
      ) : null}

      {tab === "overview" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <PageSection title="Workspace">
            <PropertyList>
              <PropertyRow label="Kind">{KIND_WS_LABEL[w.kind]}</PropertyRow>
              <PropertyRow label="Billing">{stateLabel(w.billingState)}{w.trialEndsAt ? ` · trial ends ${formatDate(w.trialEndsAt, ctx)}` : ""}</PropertyRow>
              <PropertyRow label="Owner">
                {ws.owners.length
                  ? ws.owners.map((o, i) => (
                      <span key={o.id}>
                        {i > 0 ? ", " : ""}
                        <Link className="hover:underline" href={adminRoutes.account(o.id)}>{o.name}</Link> <span className="text-muted-foreground">{o.email}</span>
                      </span>
                    ))
                  : <span className="text-destructive">No active owner</span>}
              </PropertyRow>
              <PropertyRow label="Staff">{ws.members.length}</PropertyRow>
              <PropertyRow label="Courses">{ws.courses.length} ({students} active enrolments)</PropertyRow>
              <PropertyRow label="Time zone">{w.timezone}</PropertyRow>
              <PropertyRow label="Teaching">{w.teachingOffAt ? `Switched off ${formatDate(w.teachingOffAt, ctx)}` : "On"}</PropertyRow>
              <PropertyRow label="Nexa branding">{w.hideNexaBranding ? "Hidden (white-label)" : "Shown"}</PropertyRow>
              <PropertyRow label="Tutors' own AI credits">{w.aiPersonalCredits ? "Allowed" : "Not allowed"}</PropertyRow>
              <PropertyRow label="Created">{formatDateTime(w.createdAt, ctx)}</PropertyRow>
            </PropertyList>
          </PageSection>
          <PageSection title="Raw">
            <JsonPane value={ws} title="Everything on this page" />
          </PageSection>
        </div>
      ) : null}

      {tab === "members" ? (
        <PageSection title="Staff" description="Change a person's role from their account page's Memberships tab, where ownership can be transferred too.">
          <MiniTable
            label="Members"
            headers={["Name", "Email", "Role", "Preset", "Status"]}
            empty="No staff."
            rows={ws.members.map((m) => ({
              key: m.membershipId,
              muted: m.status !== "ACTIVE",
              cells: [
                <Link key="n" className="hover:underline" href={adminRoutes.account(m.user.id, "memberships")}>{m.user.name}</Link>,
                m.user.email,
                MEMBERSHIP_ROLE_LABEL[m.role],
                m.presetRole ?? "—",
                m.status === "ACTIVE" ? "Active" : "Paused",
              ],
            }))}
          />
        </PageSection>
      ) : null}

      {tab === "courses" ? (
        <PageSection title="Courses" description="Plan billed per course; change a course's plan from the Billing tab.">
          <MiniTable
            label="Courses"
            headers={["Course", "Plan", "Override", "Active students", "Id"]}
            align={[undefined, undefined, undefined, "right"]}
            empty="No courses."
            rows={ws.courses.map((c) => ({
              key: c.id,
              cells: [
                c.title,
                c.tier ?? "—",
                c.override ? `${c.override.tierKey ?? "plan"}${c.override.until ? ` until ${formatDate(c.override.until, ctx)}` : ""}` : "—",
                c.activeStudents,
                <CopyId key="id" id={c.id} label="course id" />,
              ],
            }))}
          />
        </PageSection>
      ) : null}

      {tab === "billing" ? (
        ws.billing ? (
          <div className="flex flex-col gap-3">
            {perms.money && ws.taxDetails ? (
              <div className="flex flex-wrap justify-end gap-2">
                <CreatePlatformInvoice workspace={{ id: w.id, name: w.name }} />
                <EditWorkspaceTaxDetails workspace={{ id: w.id, name: w.name }} current={ws.taxDetails} />
              </div>
            ) : null}
            <WorkspaceDetail ws={ws.billing} ctx={ctx} canOverride={perms.money} />
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">No billing record yet{billingOn ? "" : ", and billing is switched off on this deployment"}.</p>
        )
      ) : null}

      {tab === "payouts" ? (
        <PageSection title="Payout accounts" description="Where this workspace's parent fees are paid to. Holds and releases come with the money screens.">
          <MiniTable
            label="Payout accounts"
            headers={["Business", "Bank", "Status", "Hold", "Open recoveries", "Collected, 30 days"]}
            align={[undefined, undefined, undefined, undefined, "right", "right"]}
            empty="No payout account."
            rows={ws.payoutAccounts.map((a) => ({
              key: a.id,
              cells: [
                a.businessName,
                `${a.bankName} ••${a.accountNumberLast4}`,
                a.status.toLowerCase(),
                a.hold ? <Badge key="h" variant="destructive" title={a.hold.reason}>held{a.hold.until ? ` to ${formatDate(a.hold.until, ctx)}` : ""}</Badge> : "—",
                formatRand(a.openRecoveriesCents),
                formatRand(a.collected30dCents),
              ],
            }))}
          />
        </PageSection>
      ) : null}

      {tab === "usage" ? (
        <PageSection title="Usage and caps" description="This billing period's use of each metered service, against the cap that applies. A cap from Nexa replaces the workspace's own until its last day.">
          <MiniTable
            label="Usage caps"
            headers={["Service", "Used", "Cap that applies", "At the cap", "Set by", "Until", ""]}
            align={[undefined, "right", "right"]}
            empty="No services are metered."
            rows={METERS.map((m) => {
              const caps = ws.usageCaps.filter((x) => x.meter === m);
              const applying = caps.find((x) => x.applies);
              const nexa = caps.find((x) => x.source === "ADMIN");
              const used = caps[0]?.usedThisPeriod;
              return {
                key: m,
                cells: [
                  METER_LABEL[m].label,
                  m === "STORAGE_MB" ? "Not measured" : used === undefined ? "—" : capWords(m, used).replace(/^No cap$/, "0"),
                  applying ? capWords(m, applying.limitQuantity) : "No cap",
                  applying && applying.limitQuantity !== null ? (applying.hardStop ? "Stops" : "Warns") : "—",
                  applying ? (applying.source === "ADMIN" ? "Nexa" : applying.source === "TRIAL" ? "Trial limit" : "The workspace") : "—",
                  applying?.until ? <Day key="u" iso={applying.until} ctx={ctx} /> : "—",
                  perms.money ? <SetUsageCap key="a" workspace={{ id: w.id, name: w.name }} cap={{ meter: m, limitQuantity: nexa?.limitQuantity ?? null, hardStop: nexa?.hardStop ?? false, until: nexa?.until ?? null }} /> : null,
                ],
              };
            })}
          />
        </PageSection>
      ) : null}

      {tab === "credits" ? (
        <>
          <PageSection title="AI credit balance" description="Grant credits from the Billing actions menu (…).">
            <PropertyList>
              {Object.keys(ws.aiCredits.balance).length ? (
                Object.entries(ws.aiCredits.balance).map(([pool, n]) => (
                  <PropertyRow key={pool} label={pool}>{n.toLocaleString("en-ZA")}</PropertyRow>
                ))
              ) : (
                <PropertyRow label="Balance">0</PropertyRow>
              )}
            </PropertyList>
          </PageSection>
          <PageSection title="Newest 20 entries">
            <MiniTable
              label="AI credit ledger"
              headers={["When", "Pool", "Kind", "Credits", "Feature", "Note"]}
              align={[undefined, undefined, undefined, "right"]}
              empty="No entries."
              rows={ws.aiCredits.ledger.map((e) => ({
                key: e.id,
                cells: [formatDateTime(e.createdAt, ctx), e.pool, String(e.kind).toLowerCase(), e.credits, e.feature ?? "—", e.note ?? "—"],
              }))}
            />
          </PageSection>
        </>
      ) : null}

      {tab === "audit" ? (
        <PageSection
          title="Audit"
          description="The newest 50 changes in this workspace or to it."
          actions={
            <Button asChild variant="outline" size="sm">
              <Link href={adminRoutes.audit({ workspaceId: w.id })}>Open in the audit log</Link>
            </Button>
          }
        >
          <AuditTimeline entries={ws.audit.map(toAuditEntry)} ctx={ctx} showTarget />
        </PageSection>
      ) : null}
    </AdminFrame>
  );
}
