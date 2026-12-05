/**
 * /dashboard/admin/staff: Nexa admins and their staff roles, the refund
 * approval threshold, and the admin sign-in rules (contracts/admin.md 8.1,
 * 8.2a). Changing roles and the threshold needs admin.staff (Super admin).
 * The sign-in rules come from the deployment's settings and are read only.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { Day } from "@/components/admin/money/money-bits";
import { STAFF_ROLE_CAN, STAFF_ROLE_LABEL, STAFF_ROLES, type StaffRole } from "@/components/admin/admin-perms";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { RefundThreshold, SetStaffRole } from "@/components/admin/team/team-actions";
import { PageSection } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { adminGetAdminSettings, adminListStaff } from "@/features/admin/console/staff-queries";

export const metadata = { title: "Staff · Nexa admin" };

const rand = (c: number) => `R${(c / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function StaffPage() {
  const { ctx, perms, viewer } = await requireAdminPage(adminRoutes.staff);
  const [staff, settings] = await Promise.all([adminListStaff(), adminGetAdminSettings()]);
  const supers = staff.filter((s) => s.role === "SUPER_ADMIN").length;

  return (
    <AdminFrame section="team" crumbs={[{ label: "Staff" }]} title="Staff and sign-in rules" description="Who can use the admin console, what each role can do, and the rules every admin session follows.">
      <PageSection title="Admins" description={`${staff.length} ${staff.length === 1 ? "admin" : "admins"}, ${supers} with Super admin. Make someone an admin from their account page.${perms.staff ? "" : " Changing roles needs the Super admin role."}`}>
        <MiniTable
          label="Admins"
          headers={["Name", "Email", "Role", "Two-step sign-in", "Admin since", ""]}
          empty="No admins."
          rows={staff.map((s) => {
            const role = s.role as StaffRole;
            const self = s.id === viewer.user.id;
            return {
              key: s.id,
              cells: [
                <Link key="n" className="hover:underline" href={adminRoutes.account(s.id)}>{s.name}{self ? " (you)" : ""}</Link>,
                <span key="e" className="text-xs">{s.email}</span>,
                <span key="r" title={STAFF_ROLE_CAN[role]}>{STAFF_ROLE_LABEL[role] ?? s.role}</span>,
                s.twoFactorEnabled ? <StatusChip key="t" tone="success">On</StatusChip> : <StatusChip key="t" tone="warning">Off</StatusChip>,
                <Day key="c" iso={s.createdAt} ctx={ctx} />,
                perms.staff && !self ? <SetStaffRole key="a" person={{ id: s.id, name: s.name, email: s.confirmToken, role }} /> : null,
              ],
            };
          })}
        />
      </PageSection>

      <PageSection title="What each role can do">
        <MiniTable
          label="Staff roles"
          headers={["Role", "Can use"]}
          empty="None."
          rows={STAFF_ROLES.map((r) => ({ key: r, cells: [STAFF_ROLE_LABEL[r], STAFF_ROLE_CAN[r]] }))}
        />
      </PageSection>

      <PageSection
        title="Second-admin approval"
        description="Deleting an account now and moving workspace ownership always need a second admin. Refunds need one above the threshold."
        actions={perms.staff ? <RefundThreshold cents={settings.refundApprovalCents} /> : null}
      >
        <p className="text-sm">
          Refunds above <span className="font-medium tabular-nums">{rand(settings.refundApprovalCents)}</span> wait for a second admin.
          {settings.updatedAt ? <span className="text-muted-foreground"> Changed <Day iso={settings.updatedAt} ctx={ctx} />.</span> : null}
        </p>
      </PageSection>

      <PageSection title="Admin sign-in rules" description="Set in the deployment's settings, not here.">
        <MiniTable
          label="Admin sign-in rules"
          headers={["Rule", "Now"]}
          empty="None."
          rows={[
            { key: "session", cells: ["Sign in again after", `${settings.sessionHours} hours`] },
            { key: "idle", cells: ["Sign in again after being idle for", `${settings.idleMinutes} minutes`] },
            { key: "ip", cells: ["Only from listed networks", settings.ipAllowListOn ? "On" : "Off: any network"] },
          ]}
        />
      </PageSection>
    </AdminFrame>
  );
}
