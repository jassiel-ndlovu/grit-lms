-- CreateEnum
CREATE TYPE "LeaderboardScore" AS ENUM ('PRACTICE', 'TASKS', 'TEST', 'POINTS');

-- CreateEnum
CREATE TYPE "LeaderboardPeriod" AS ENUM ('WEEK', 'MONTH', 'DATES', 'ALL');

-- CreateTable
CREATE TABLE "Leaderboard" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "score" "LeaderboardScore" NOT NULL,
    "period" "LeaderboardPeriod" NOT NULL,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "testId" TEXT,
    "fullNames" BOOLEAN NOT NULL DEFAULT false,
    "createdByUserId" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Leaderboard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeaderboardCourse" (
    "leaderboardId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,

    CONSTRAINT "LeaderboardCourse_pkey" PRIMARY KEY ("leaderboardId","courseId")
);

-- CreateTable
CREATE TABLE "LeaderboardPoints" (
    "id" TEXT NOT NULL,
    "leaderboardId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "givenByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeaderboardPoints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PracticeDay" (
    "studentId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "answered" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PracticeDay_pkey" PRIMARY KEY ("studentId","courseId","day")
);

-- CreateIndex
CREATE INDEX "Leaderboard_workspaceId_idx" ON "Leaderboard"("workspaceId");

-- CreateIndex
CREATE INDEX "Leaderboard_testId_idx" ON "Leaderboard"("testId");

-- CreateIndex
CREATE INDEX "LeaderboardCourse_courseId_idx" ON "LeaderboardCourse"("courseId");

-- CreateIndex
CREATE INDEX "LeaderboardPoints_leaderboardId_idx" ON "LeaderboardPoints"("leaderboardId");

-- CreateIndex
CREATE INDEX "LeaderboardPoints_studentId_idx" ON "LeaderboardPoints"("studentId");

-- CreateIndex
CREATE INDEX "PracticeDay_courseId_day_idx" ON "PracticeDay"("courseId", "day");

-- AddForeignKey
ALTER TABLE "Leaderboard" ADD CONSTRAINT "Leaderboard_testId_fkey" FOREIGN KEY ("testId") REFERENCES "Test"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaderboardCourse" ADD CONSTRAINT "LeaderboardCourse_leaderboardId_fkey" FOREIGN KEY ("leaderboardId") REFERENCES "Leaderboard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaderboardCourse" ADD CONSTRAINT "LeaderboardCourse_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeaderboardPoints" ADD CONSTRAINT "LeaderboardPoints_leaderboardId_fkey" FOREIGN KEY ("leaderboardId") REFERENCES "Leaderboard"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PracticeDay" ADD CONSTRAINT "PracticeDay_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

