/**
 * /dashboard/admin/billing/invoices/[id] — moved. A platform invoice's page
 * is now the console's /dashboard/admin/money/invoices/[id], which shows
 * drafts and every invoice action. Old links land there.
 */

import { permanentRedirect } from "next/navigation";

import { adminRoutes } from "@/components/admin/routes";

export default async function OldAdminInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  permanentRedirect(adminRoutes.invoice(id));
}
