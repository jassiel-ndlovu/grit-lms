/**
 * Tax details on a platform invoice (docs/revamp/contracts/admin.md 8.8).
 * Both parties' details are copied onto the invoice when it is issued, so a
 * later change to Nexa's or the workspace's details never rewrites it.
 */

import "server-only";

import type { Prisma } from "@/generated/prisma";

export type TaxParty = { legalName: string | null; address: string | null; vatNumber: string | null };
export type TaxDetails = { vatRegistered: boolean; vatRateBps: number | null; supplier: TaxParty; customer: TaxParty & { name: string } };

type Db = Pick<Prisma.TransactionClient, "billingConfig" | "workspace">;

/** The snapshot to store as `PlatformInvoice.taxDetails` for an invoice issued now. */
export async function taxDetailsSnapshot(db: Db, workspaceId: string): Promise<Prisma.InputJsonValue> {
  const [config, ws] = await Promise.all([
    db.billingConfig.findUnique({ where: { id: "singleton" }, select: { vatRegistered: true, vatNumber: true, vatRateBps: true, legalName: true, address: true } }),
    db.workspace.findUnique({ where: { id: workspaceId }, select: { name: true, subscription: { select: { legalName: true, billingAddress: true, customerVatNumber: true } } } }),
  ]);
  const registered = config?.vatRegistered ?? false;
  const details: TaxDetails = {
    vatRegistered: registered,
    vatRateBps: registered ? (config?.vatRateBps ?? null) : null,
    supplier: { legalName: config?.legalName ?? null, address: config?.address ?? null, vatNumber: registered ? (config?.vatNumber ?? null) : null },
    customer: {
      name: ws?.name ?? "",
      legalName: ws?.subscription?.legalName ?? null,
      address: ws?.subscription?.billingAddress ?? null,
      vatNumber: ws?.subscription?.customerVatNumber ?? null,
    },
  };
  return details as unknown as Prisma.InputJsonValue;
}

/** Reads a stored snapshot; null for invoices issued before batch 3. */
export function readTaxDetails(v: unknown): TaxDetails | null {
  if (!v || typeof v !== "object") return null;
  const t = v as Partial<TaxDetails>;
  if (!t.supplier || !t.customer) return null;
  return t as TaxDetails;
}
