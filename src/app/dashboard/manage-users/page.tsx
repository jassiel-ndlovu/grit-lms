/**
 * /dashboard/manage-users: retired 5 Dec 2026. Nexa admins manage every
 * account from the admin console's Accounts (/dashboard/admin/accounts);
 * tutors and organisation staff manage their own students at
 * /dashboard/students, as before.
 */

import { redirect } from "next/navigation";

import { adminRoutes } from "@/components/admin/routes";
import { getViewer } from "@/lib/viewer";

export default async function ManageUsersPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/auth");
  if (viewer.user.platformRole === "NEXA_ADMIN") redirect(adminRoutes.accounts);
  if (viewer.persona === "staff") redirect("/dashboard/students");
  redirect("/dashboard");
}
