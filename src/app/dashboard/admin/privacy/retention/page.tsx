/**
 * /dashboard/admin/privacy/retention: how long each kind of record is kept
 * (contracts/admin.md 8.13, 8.14a, adminListRetentionRules). Rules ship
 * off; changing one needs admin.delete and admin.staff and the data type
 * typed to confirm.
 */

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { Day } from "@/components/admin/money/money-bits";
import { EditRetentionRule } from "@/components/admin/privacy/privacy-actions";
import { keepWords } from "@/components/admin/privacy/privacy-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { StatusChip } from "@/components/shell/status-chip";
import { adminListRetentionRules } from "@/features/admin/console/privacy-queries";

export const metadata = { title: "Data retention · Nexa admin" };

export default async function RetentionPage() {
  const { ctx, perms } = await requireAdminPage(adminRoutes.dataRetention);
  const rules = await adminListRetentionRules();
  const can = perms.delete && perms.staff;
  const on = rules.filter((r) => r.enabled).length;

  return (
    <AdminFrame
      section="privacy"
      crumbs={[{ label: "Data retention" }]}
      title="Data retention"
      description={`How long each kind of record is kept before the daily housekeeping job deletes it. ${on ? `${on} of ${rules.length} rules are on.` : "Every rule is off, so nothing is deleted by age yet."} Invoices, payments, refunds and credit notes are kept 5 years for tax law and have no rule.`}
    >
      {!can ? <p className="text-muted-foreground text-sm">Changing a rule needs both the delete and the staff permissions.</p> : null}
      <MiniTable
        label="Retention rules"
        headers={["Records", "Keep for", "At least", "Deleting", "Older than the period today", "Changed", ""]}
        align={[undefined, undefined, undefined, undefined, "right"]}
        empty="No rules."
        rows={rules.map((r) => ({
          key: r.dataType,
          cells: [
            <span key="l" className="flex flex-col">
              {r.label}
              <code className="text-muted-foreground text-xs">{r.dataType}</code>
              {r.note ? <span className="text-muted-foreground text-xs">{r.note}</span> : null}
            </span>,
            <span key="k" className="flex flex-col">
              {keepWords(r.keepDays)}
              {r.keepDays !== r.defaultDays ? <span className="text-muted-foreground text-xs">Default {keepWords(r.defaultDays)}</span> : null}
            </span>,
            keepWords(r.minimumDays),
            r.enabled ? <StatusChip key="e" tone="warning">On</StatusChip> : <StatusChip key="e">Off</StatusChip>,
            r.dueNow.toLocaleString("en-ZA"),
            <Day key="u" iso={r.updatedAt} ctx={ctx} />,
            can ? <EditRetentionRule key="x" rule={{ dataType: r.dataType, label: r.label, keepDays: r.keepDays, minimumDays: r.minimumDays, enabled: r.enabled, dueNow: r.dueNow }} /> : null,
          ],
        }))}
      />
      <p className="text-muted-foreground text-sm">Rows tied to an account or workspace under a legal hold are always skipped. Each run deletes at most 20,000 rows per rule; the counts are in the housekeeping job&apos;s runs.</p>
    </AdminFrame>
  );
}
