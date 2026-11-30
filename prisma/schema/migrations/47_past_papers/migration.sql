-- Past papers (contracts/past-papers.md): the paper files on a test, and who confirmed the right to use them.
ALTER TABLE "Test" ADD COLUMN     "paperFileUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "paperRightsAt" TIMESTAMP(3),
ADD COLUMN     "paperRightsByUserId" TEXT;
