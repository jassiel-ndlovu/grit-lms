-- Admin console (contracts/admin.md): account and workspace suspension, payout holds, discount code limits, console-made invoices. Additive only.
ALTER TABLE "User" ADD COLUMN     "suspendedAt" TIMESTAMP(3),
ADD COLUMN     "suspendedUntil" TIMESTAMP(3),
ADD COLUMN     "suspendReason" VARCHAR(500),
ADD COLUMN     "suspendedById" TEXT;

ALTER TABLE "Workspace" ADD COLUMN     "suspendedAt" TIMESTAMP(3),
ADD COLUMN     "suspendReason" VARCHAR(500),
ADD COLUMN     "suspendedById" TEXT;

ALTER TABLE "PayoutAccount" ADD COLUMN     "holdAt" TIMESTAMP(3),
ADD COLUMN     "holdUntil" TIMESTAMP(3),
ADD COLUMN     "holdReason" VARCHAR(500);

ALTER TABLE "DiscountCode" ADD COLUMN     "workspaceIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "maxPerWorkspace" INTEGER;

ALTER TABLE "PlatformInvoice" ADD COLUMN     "consoleMade" BOOLEAN NOT NULL DEFAULT false;
