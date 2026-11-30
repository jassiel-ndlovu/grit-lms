# Contract: past papers (exam mode)

Owner: Agent B. Reader: Agent A. Status: **Draft 1, 2026-12-01**, approved by the owner. Built in migration 47.
From #216 phase 2: "Practice sets with spaced repetition; past-paper exam mode".

**Answer first.** A tutor turns a paper they may use into a test without retyping it:
- they upload the paper (and any addendum or formula sheet);
- they type the question numbers and marks;
- students write it beside the paper, timed, in one sitting.

Nexa hosts no papers itself (owner decision, 1 Dec): DBE and IEB papers are copyrighted.

## What the tutor does

1. **Tests → "From a past paper"** (`/dashboard/tutor-tests/new?paper=1`). Upload the question paper as a PDF. An addendum, a formula sheet or a data sheet can be added as extra PDFs.
2. **Confirm the right to use it.** One tick: "I may use this paper with my students (my own paper, or one my school or organisation may share)." Nexa keeps who ticked it and when. The paper is only ever shown to students on the course.
3. **Type the answer sheet** (the "Answer sheet" button above the questions; it replaces the questions there). Use one line per question you mark, as numbered on the paper:
   - The format is the number, then the marks, then an optional answer kind, e.g. `1.1 2`, `1.2.1 3 maths`, `2.4 6 photo`, `3.1 1 choice`.
   - Answer kinds:
     - **written** (the default);
     - **maths** (typed in the maths field);
     - **photo** (a photo or scan of handwritten working);
     - **choice** (A to D).
   - "Question 1.1", "Q1.1", "(2)", "2 marks" and `#` comments are fine. Lines may come in any order.
   - The sheet uses the decimal numbering (1, 1.1, 1.1.1), so it matches the paper. Gaps are refused with a reason ("1.2 is missing"). The total marks are added up and shown against the paper's total, so a typo stands out.
4. **Memo.** Uploaded like any test's memo. Students see it once their marks are released (today's rule).
5. Time limit, due date, extra time and one attempt work as for any test.

The sheet is ordinary test questions, so marking, the gradebook, released marks, item analysis and leaderboards all work unchanged. A tutor can still edit it in the test designer afterwards.

## What the student sees

- **Wide screens:** the paper on the left and the answer sheet on the right, each scrolling on its own.
- **Phones:** two tabs, "Paper" and "Answers".
- Exam conditions: the timer and automatic hand-in as today. Nothing is marked or shown until they hand in.
- Each answer box is labelled with the paper's number and its marks, e.g. "1.2.1 (3 marks)".

## Marking

The marking page shows the paper and the memo in a panel beside the answers, so the tutor can mark question by question. The tutor's preview shows the paper as students see it. After handing in, the student's review page links to the paper (the memo still waits for released marks).

Rules: `lib/answer-sheet.ts`, checked in `scripts/check-answer-sheet.ts`. Adding a paper file without the tick is refused on the server; removing every paper file makes it an ordinary test and clears the tick.

## Data (one small migration)

`Test` gains:
- `paperFileUrls String[]` (empty = an ordinary test);
- `paperRightsByUserId String?` and `paperRightsAt DateTime?`.

Files are uploaded like memo files (`tests/<id>/questions/paper/…`, tutor-only). Nothing is added for students.

## Not in this draft

- **Self-marked practice papers:** students sit one any time, see the memo straight after, and mark themselves, with nothing going to the gradebook. Owner decision, 1 Dec: later.
- **Turning an existing ordinary test into a past paper:** start a new one from the paper instead.
- **Reading the answer sheet out of the PDF with AI.**
- **A Nexa library of papers:** only with written permission from the DBE or IEB.

## For A

Nothing to build. Test exports (`users/export.ts`) needn't change: the paper is the tutor's file, not the student's data.
