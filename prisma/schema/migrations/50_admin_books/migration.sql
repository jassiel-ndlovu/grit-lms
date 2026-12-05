-- Admin console batch 3, the books (docs/revamp/contracts/admin.md 8.5 to 8.8). Additive only.

-- 8.8 Tax details
ALTER TABLE "BillingConfig" ADD COLUMN "legalName" VARCHAR(200);
ALTER TABLE "BillingConfig" ADD COLUMN "address" VARCHAR(500);
ALTER TABLE "Subscription" ADD COLUMN "billingAddress" VARCHAR(500);
ALTER TABLE "PlatformInvoice" ADD COLUMN "taxDetails" JSONB;

-- 8.7 Closed periods
CREATE TABLE "AccountingPeriod" (
    "month" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL,
    "closedById" TEXT NOT NULL,
    "reopenedAt" TIMESTAMP(3),
    "reopenedById" TEXT,
    "reopenReason" VARCHAR(500),
    CONSTRAINT "AccountingPeriod_pkey" PRIMARY KEY ("month")
);

-- 8.5 Settlement reconciliation
CREATE TYPE "ReconciliationKind" AS ENUM ('MISSING_LOCAL', 'MISSING_PROVIDER', 'AMOUNT_MISMATCH', 'STATUS_MISMATCH', 'FEE_MISMATCH', 'REFUND_MISMATCH');
CREATE TYPE "ReconciliationStatus" AS ENUM ('OPEN', 'RESOLVED');
CREATE TABLE "ReconciliationItem" (
    "id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "kind" "ReconciliationKind" NOT NULL,
    "reference" TEXT NOT NULL,
    "paymentId" TEXT,
    "refundId" TEXT,
    "localCents" INTEGER,
    "providerCents" INTEGER,
    "detail" JSONB NOT NULL,
    "status" "ReconciliationStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReconciliationItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ReconciliationItem_day_kind_reference_key" ON "ReconciliationItem"("day", "kind", "reference");
CREATE INDEX "ReconciliationItem_status_day_idx" ON "ReconciliationItem"("status", "day");

-- 8.6 Revenue metrics
CREATE TABLE "RevenueSnapshot" (
    "month" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "mrrCents" INTEGER NOT NULL,
    "tierMix" JSONB NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RevenueSnapshot_pkey" PRIMARY KEY ("month", "workspaceId")
);
CREATE INDEX "RevenueSnapshot_workspaceId_idx" ON "RevenueSnapshot"("workspaceId");
