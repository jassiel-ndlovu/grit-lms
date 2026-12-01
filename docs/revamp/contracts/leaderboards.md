# Contract: leaderboards

Owner: Agent B. Reader: Agent A. Status: **Draft 2, 2026-12-01**, approved by the owner. Draft 2 adds parents' view of their child's place. Built in migration 46; hidden until A moves the service to "v1".
Service: `leaderboards` (Pro), today "later" in A's catalogue.

**Answer first.** A leaderboard is something a tutor or the organisation sets up, not one fixed board. Each board has:
- a **score**: what it ranks;
- a **period**: when it counts;
- **who's on it**: which courses' students take part.

A board can be a competition that updates live, a weekly or monthly board that starts again by itself, or a board for any task the tutor scores by hand.

## Scores

| Score | Ranks by | Data |
| --- | --- | --- |
| **Practice effort** | Questions answered in the period. Ties go to the student who practised on more days. | New `PracticeDay`: one row per student, course and day |
| **Tasks done** | Assignments and tests handed in during the period. On-time hand-ins count first. | Existing hand-ins |
| **Test** (a competition) | One chosen test: marks, then the shorter time taken. Live while the test is open; only marks the students may see count. | Existing submissions |
| **Points** | Points a tutor gives, each with a reason ("Won the spelling bee", "Helped a classmate"). | New `LeaderboardPoints` |

Coding competitions use the **Test** score. Their code questions are marked by hand until the automarker comes back from parked. Judge mode stays parked.

## Periods

- **This week** (Monday to Sunday) or **this month**, in the workspace's time zone. These start again by themselves, and last period's top three stay visible.
- **Set dates**, for a competition or a term.
- **All time.**

## Who's on it, and who sees it

- **Who sets one up:** a tutor, for courses they teach. An owner or admin, for any courses in the organisation, across branches.
- **Everyone enrolled appears** (owner decision, 16 Nov). Students who haven't started yet are listed together at the bottom, not ranked.
- **Students** see the top ten and their own place. **Tutors** see everyone.
- **Names:** first name and last initial ("Thandi M."). The person who set up the board can show full names instead.
- **Parents** see their child's place on each open board ("3rd of 18", "Joint 3rd of 18" out of those who've started, or "Not started yet") and the child's own score, on the child's page. Never the board or other students. Marks follow the child's rule: they count once the child may see them (Draft 2).
- **A test board** shows marks, so it's for competitions a tutor chooses to run. Effort boards never show marks.
- **Live:** the board page refreshes every 15 seconds while a test board's test is open, and every minute otherwise.

## Data (one migration)

- `Leaderboard`:
  - `id`, `workspaceId`, `title`, `score` (`PRACTICE`, `TASKS`, `TEST`, `POINTS`), `period` (`WEEK`, `MONTH`, `DATES`, `ALL`), `startsAt?`, `endsAt?`;
  - `testId?`, `fullNames`, `createdByUserId`, `archivedAt?`;
  - the courses it covers.
- `LeaderboardPoints`: `leaderboardId`, `studentId`, `points`, `reason`, `givenByUserId`, `createdAt`.
- `PracticeDay`: `studentId`, `courseId`, `day`, `answered`. Written when a practice answer is saved.

Deleting a course deletes its boards' course links and its `PracticeDay` rows. The tables have no relation to `Student` (A's file), so account deletion removes them by `studentId` (For A, item 2). Ranks are worked out when a board is read, never stored.

## For A

1. Move `leaderboards` from "later" to "v1" in the catalogue (Pro, per course). A board covering several courses shows only while every course has the service.
2. Account deletion and the POPIA export: `PracticeDay` and `LeaderboardPoints` hold a student's activity. Please delete both by `studentId` in `users/deletion.ts` and add both to `users/export.ts`.
