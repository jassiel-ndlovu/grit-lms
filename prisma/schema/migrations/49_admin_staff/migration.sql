-- Admin console batch 2 (contracts/admin.md 8.1, 8.2): Nexa staff roles, two-person approval, admin session idle time. Additive only.
CREATE TYPE "NexaStaffRole" AS ENUM ('SUPPORT', 'FINANCE', 'ENGINEERING', 'SUPER_ADMIN');

CREATE TYPE "AdminApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'EXECUTED', 'FAILED');

ALTER TABLE "User" ADD COLUMN     "nexaStaffRole" "NexaStaffRole";

ALTER TABLE "Session" ADD COLUMN     "adminSeenAt" TIMESTAMP(3);

CREATE TABLE "AdminApproval" (
    "id" TEXT NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "input" JSONB NOT NULL,
    "preview" JSONB NOT NULL,
    "targetType" VARCHAR(40) NOT NULL,
    "targetId" TEXT,
    "workspaceId" TEXT,
    "requestedById" TEXT NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "AdminApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" VARCHAR(500),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "executedAt" TIMESTAMP(3),
    "result" JSONB,
    "error" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminApproval_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AdminSettings" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "refundApprovalCents" INTEGER NOT NULL DEFAULT 500000,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminSettings_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AdminApproval_status_expiresAt_idx" ON "AdminApproval"("status", "expiresAt");

CREATE INDEX "AdminApproval_requestedById_createdAt_idx" ON "AdminApproval"("requestedById", "createdAt");
