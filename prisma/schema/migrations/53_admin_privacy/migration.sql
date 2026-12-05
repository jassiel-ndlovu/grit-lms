-- 53_admin_privacy (contracts/admin.md 8.12 to 8.15): data requests, retention rules,
-- legal holds, support assignment and timers, canned replies, merged accounts. Additive only.
-- CreateEnum
CREATE TYPE "DataRequestKind" AS ENUM ('EXPORT', 'DELETION');

-- CreateEnum
CREATE TYPE "DataRequestVia" AS ENUM ('SELF', 'SUPPORT', 'EMAIL');

-- CreateEnum
CREATE TYPE "DataRequestStatus" AS ENUM ('RECEIVED', 'VERIFYING', 'IN_PROGRESS', 'DONE', 'REFUSED');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "mergedIntoUserId" TEXT;

-- AlterTable
ALTER TABLE "SupportQuery" ADD COLUMN     "assignedToId" TEXT,
ADD COLUMN     "firstStaffReplyAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "DataRequest" (
    "id" TEXT NOT NULL,
    "kind" "DataRequestKind" NOT NULL,
    "userId" TEXT NOT NULL,
    "via" "DataRequestVia" NOT NULL,
    "status" "DataRequestStatus" NOT NULL DEFAULT 'RECEIVED',
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "assignedToId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "verifiedHow" VARCHAR(500),
    "completedAt" TIMESTAMP(3),
    "completion" JSONB,
    "refusedReason" VARCHAR(1000),
    "supportQueryId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "DataRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RetentionRule" (
    "dataType" VARCHAR(40) NOT NULL,
    "keepDays" INTEGER NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RetentionRule_pkey" PRIMARY KEY ("dataType")
);

-- CreateTable
CREATE TABLE "LegalHold" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "workspaceId" TEXT,
    "reason" VARCHAR(1000) NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "releasedById" TEXT,
    "releaseReason" VARCHAR(500),

    CONSTRAINT "LegalHold_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportCannedReply" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "body" VARCHAR(5000) NOT NULL,
    "topic" "SupportTopic",
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "SupportCannedReply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DataRequest_status_dueAt_idx" ON "DataRequest"("status", "dueAt");

-- CreateIndex
CREATE INDEX "DataRequest_userId_kind_idx" ON "DataRequest"("userId", "kind");

-- CreateIndex
CREATE INDEX "LegalHold_userId_releasedAt_idx" ON "LegalHold"("userId", "releasedAt");

-- CreateIndex
CREATE INDEX "LegalHold_workspaceId_releasedAt_idx" ON "LegalHold"("workspaceId", "releasedAt");

-- CreateIndex
CREATE INDEX "SupportCannedReply_archivedAt_topic_idx" ON "SupportCannedReply"("archivedAt", "topic");

-- CreateIndex
CREATE INDEX "SupportQuery_assignedToId_status_idx" ON "SupportQuery"("assignedToId", "status");

