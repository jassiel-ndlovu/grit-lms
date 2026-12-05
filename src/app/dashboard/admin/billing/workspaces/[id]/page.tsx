/**
 * /dashboard/admin/billing/workspaces/[id]: moved 5 Dec 2026 to the admin
 * console's workspace page, Billing tab, which holds the same tools.
 */

import { permanentRedirect } from "next/navigation";

import { adminRoutes } from "@/components/admin/routes";

export default async function OldWorkspaceBillingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  permanentRedirect(adminRoutes.workspace(id, "billing"));
}
