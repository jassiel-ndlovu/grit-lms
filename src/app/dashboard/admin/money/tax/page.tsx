/**
 * /dashboard/admin/money/tax: Nexa's VAT registration, rate and the
 * details on its tax invoices (contracts/admin.md 8.8a,
 * adminGetTaxSettings). Changing them needs admin.pricing and the typed
 * "VAT <rate in basis points>". Invoice numbering lives on Closed months.
 */

import Link from "next/link";

import { AdminFrame } from "@/components/admin/admin-frame";
import { MiniTable } from "@/components/admin/mini-table";
import { EditTaxSettings } from "@/components/admin/money/books-actions";
import { bpsPercent } from "@/components/admin/money/books-labels";
import { requireAdminPage } from "@/components/admin/require-admin";
import { adminRoutes } from "@/components/admin/routes";
import { PageSection } from "@/components/shell/page-frame";
import { StatusChip } from "@/components/shell/status-chip";
import { adminGetTaxSettings } from "@/features/admin/console/books-queries";

export const metadata = { title: "VAT and numbering · Nexa admin" };

export default async function TaxPage() {
  const { perms } = await requireAdminPage(adminRoutes.tax);
  const t = await adminGetTaxSettings();
  const missing = t.vatRegistered ? [] : [!t.legalName && "legal name", !t.address && "address"].filter(Boolean);

  return (
    <AdminFrame
      section="money"
      crumbs={[{ label: "VAT and numbering" }]}
      title="VAT and numbering"
      description="What Nexa's own invoices say about Nexa. Each invoice keeps the details it was issued with; a change here applies to invoices issued from now on."
      status={t.vatRegistered ? <StatusChip tone="success">VAT registered</StatusChip> : <StatusChip tone="neutral">Not VAT registered</StatusChip>}
      actions={perms.pricing ? <EditTaxSettings settings={t} /> : null}
    >
      <PageSection title="On Nexa's invoices" description={perms.pricing ? undefined : "Changing these needs the Finance or Super admin role."}>
        <MiniTable
          label="VAT and invoice details"
          headers={["Detail", "Now"]}
          empty="None."
          rows={[
            { key: "reg", cells: ["Registered for VAT", t.vatRegistered ? "Yes" : "No"] },
            { key: "num", cells: ["VAT number", t.vatNumber ?? "—"] },
            { key: "rate", cells: ["Rate", t.vatRegistered ? bpsPercent(t.vatRateBps) : `${bpsPercent(t.vatRateBps)}, not charged while not registered`] },
            { key: "from", cells: ["Rate applies from", t.vatEffectiveFrom ?? "—"] },
            { key: "name", cells: ["Legal name", t.legalName ?? "—"] },
            { key: "addr", cells: ["Address", <span key="a" className="whitespace-pre-line">{t.address ?? "—"}</span>] },
          ]}
        />
        {missing.length ? <p className="text-muted-foreground mt-2 text-sm">Invoices go out without a {missing.join(" or ")} until they&apos;re filled in.</p> : null}
      </PageSection>

      <PageSection title="Numbering" description="Platform invoices are numbered NX-year-sequence, without gaps.">
        <p className="text-sm">
          See each year&apos;s first and last number, and any missing, on <Link className="underline" href={adminRoutes.periods}>Closed months</Link>.
        </p>
      </PageSection>
    </AdminFrame>
  );
}
