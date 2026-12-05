/**
 * GET /api/admin/data-requests/<id>/export: the person's data export for a
 * verified EXPORT request, as a JSON download (contracts/admin.md 8.12).
 * Needs admin.delete. Downloading marks the request DONE with what the file
 * held; the admin sends it to the person. Writes one audit row.
 */

import { NextResponse } from "next/server";

import { audit, requireAdmin } from "@/features/admin/console/client";
import { AdminError } from "@/features/admin/console/core";
import { runProblem } from "@/features/admin/console/privacy-core";
import { exportCounts, exportUserData } from "@/features/users/export";
import { prisma } from "@/lib/db";
import { ViewerError } from "@/lib/viewer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let admin;
  try {
    admin = await requireAdmin("admin.delete");
  } catch (e) {
    if (e instanceof ViewerError) return NextResponse.json({ error: "Not allowed" }, { status: e.code === "UNAUTHENTICATED" ? 401 : 403 });
    if (e instanceof AdminError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.code === "REAUTH_REQUIRED" ? 401 : 403 });
    throw e;
  }
  const r = await prisma.dataRequest.findUnique({ where: { id }, select: { kind: true, status: true, verifiedAt: true, via: true, userId: true } });
  if (!r || r.kind !== "EXPORT") return NextResponse.json({ error: "No such export request" }, { status: 404 });
  const problem = runProblem(r);
  if (problem) return NextResponse.json({ error: problem }, { status: 409 });
  const u = await prisma.user.findUnique({ where: { id: r.userId }, select: { deletedAt: true } });
  if (!u || u.deletedAt) return NextResponse.json({ error: "This account was deleted" }, { status: 409 });

  const now = new Date();
  const data = await exportUserData(r.userId, { userId: admin.userId, workspaceId: null }, now);
  const completion = { counts: exportCounts(data), deliveredAs: "admin download", exportedAt: now.toISOString() };
  await prisma.$transaction(async (tx) => {
    await tx.dataRequest.update({ where: { id }, data: { status: "DONE", completedAt: now, completion } });
    await audit(tx, admin, { action: "admin.data_request.export", targetType: "DataRequest", targetId: id, reason: "Data request export downloaded", extra: { userId: r.userId } });
  });
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="nexa-data-request-${id}.json"`,
      "Cache-Control": "private, no-store",
    },
  });
}
