-- Admin console batch 4, usage (docs/revamp/contracts/admin.md 8.3, 8.4, 8.11). Additive only.

-- 8.3 Workspace caps
ALTER TYPE "Meter" ADD VALUE 'AI_SPEND_CENTS';
ALTER TABLE "UsageCap" ADD COLUMN "until" TIMESTAMP(3);

-- 8.11 AI usage and cost
ALTER TABLE "BillingConfig" ADD COLUMN "usdZarRate" DOUBLE PRECISION NOT NULL DEFAULT 18.5;
ALTER TABLE "AdminSettings" ADD COLUMN "dailyPlatformAlertUsd" INTEGER;
ALTER TABLE "AdminSettings" ADD COLUMN "aiAlertSentOn" TEXT;

-- 8.4 Feature flags
CREATE TABLE "FeatureFlag" (
    "key" TEXT NOT NULL,
    "killed" BOOLEAN NOT NULL DEFAULT false,
    "rolloutBps" INTEGER NOT NULL DEFAULT 10000,
    "note" VARCHAR(500),
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "FeatureFlag_pkey" PRIMARY KEY ("key")
);
CREATE TABLE "FeatureFlagWorkspace" (
    "key" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "updatedById" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "FeatureFlagWorkspace_pkey" PRIMARY KEY ("key","workspaceId")
);
CREATE INDEX "FeatureFlagWorkspace_workspaceId_idx" ON "FeatureFlagWorkspace"("workspaceId");
