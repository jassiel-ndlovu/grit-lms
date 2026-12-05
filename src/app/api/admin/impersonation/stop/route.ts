/**
 * Ends an impersonation and signs the Nexa admin back in, also after the
 * impersonation session has run out (docs/revamp/contracts/admin.md 3.6).
 */

import { NextResponse, type NextRequest } from "next/server";

import { stopImpersonationNow } from "@/features/admin/console/impersonation";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const r = await stopImpersonationNow();
  const to = r.restored ? (r.viewedUserId ? `/dashboard/admin/accounts/${r.viewedUserId}` : "/dashboard") : "/auth";
  return NextResponse.redirect(new URL(to, req.url));
}
