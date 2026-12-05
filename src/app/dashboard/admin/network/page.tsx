/**
 * /dashboard/admin/network: where a Nexa admin lands when the console is
 * refused for their network (contracts/admin.md 8.2a, IP_NOT_ALLOWED).
 * Checks only that they are a Nexa admin, since the console's own check is
 * what sent them here.
 */

import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ShieldAlert } from "lucide-react";

import { PageFrame, PageTitle } from "@/components/shell/page-frame";
import { Button } from "@/components/ui/button";
import { getViewer } from "@/lib/viewer";

export const metadata = { title: "Not from this network · Nexa admin" };

export default async function AdminNetworkPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/auth");
  if (viewer.user.platformRole !== "NEXA_ADMIN") notFound();
  return (
    <PageFrame type="list" breadcrumb={[{ label: "Nexa admin" }]} helpHref={null}>
      <div className="mx-auto flex max-w-lg flex-col items-start gap-4 py-12">
        <ShieldAlert aria-hidden className="text-destructive size-8" />
        <PageTitle title="The admin console can't be used from this network" description="Nexa only opens the console from the networks on its allow-list. Connect from an office network or the VPN, then try again. This attempt is in the audit log." />
        <Button asChild variant="outline">
          <Link href="/dashboard/admin/accounts">Try again</Link>
        </Button>
      </div>
    </PageFrame>
  );
}
