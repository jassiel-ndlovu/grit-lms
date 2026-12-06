-- 54_fees_setup (contracts/billing.md section 3, viewer.md onboarding): discount codes limited
-- to some courses, workspace subjects, and a saved "hide the setup list". Additive only.
-- AlterTable
ALTER TABLE "DiscountCode" ADD COLUMN     "courseIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "onboardingDismissedAt" TIMESTAMP(3),
ADD COLUMN     "subjects" TEXT[] DEFAULT ARRAY[]::TEXT[];
