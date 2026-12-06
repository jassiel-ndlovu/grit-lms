# Agent B backlog

Saved on 2026-12-06, after the admin console (#297) merged, so the work can
be picked up later. It collects the "Not done" and "Next" items from every
entry in `HANDOFF.md`. Items the code already shows as done were left out:
the Phase 0 editor and shell steps, `check-page-frame.ts`, extra time per
student, the rubric editor, `setUsageCap` and the legacy `course-card.tsx`.

Most items are older than the admin console. **Check each one against the
code before starting it**, since a later PR may have done it. The HANDOFF
entry named in brackets has the background.

## Admin console

- A discount code on a new one-off platform invoice. It needs a code picker
  in the one-off invoice dialog (workspace Billing tab). [2026-12-05 admin
  console]
- Try the console's actions and CSV exports on the Preview. Every page and
  dialog has been opened there, but nothing was submitted or downloaded,
  since each writes an audit row. Needs the owner's OK and a sign-in as a
  Nexa admin. [2026-12-05 admin console]
- The data retention rules are on in the Preview database by the owner's
  choice, and off in production. Nothing to build; don't "fix" it.

## Learning pages

Done on 2026-12-06 (`revamp/b-backlog-notes`): parents see a child's topic
map, Alt+↓ twice moves two questions, assignment marking has Save and next,
Ctrl+Enter and how many are marked, and search finds every course an
owner or admin can open, not only the ones they teach. Found already done: read-only courses
for content.view, and the assignment page no longer uses the events
context.

- Search still chooses what to search by the old account role (student,
  tutor, admin); staff without the tutor role get no results. [2026-11-21
  owner course access]
- Maths in students' short answers. Needs the owner's decision on how a
  maths answer is stored and compared. [2026-11-20 maths input]
- Show the tutor which questions a student flagged in the runner. Needs a
  `flaggedQuestionIds` column on TestSubmission (B's schema, an additive
  migration); the change was held for the owner's OK. [2026-11-20 test
  runner]
- Parents and the class page: the class page is the tutor's live class
  tool, so there's nothing obvious to show a parent. Ask the owner what
  they meant. [2026-11-24 Nexus UI]
- Waiting on A (asked 2026-12-06): retiring `/api/events`, tutor-to-parent
  messages, and a lockdown flag on tests.

## Fees and payouts

Done on 2026-12-06: adult students who see their own fees get the Fees
link; admins refund a fee invoice from its console page (Recoveries links
there); billing copy no longer names the payment provider. Found already
done: owner screens for fee discount codes (`/dashboard/fees/discounts`).

Waiting on A (asked 2026-12-06), then B adds the UI:
- `listFeeInvoices` items with `learnerId` and `courseNames` (the Fees
  table's course column and student link).
- The tutor's name on `getPayoutSettings` accounts (the tutors table).
- `getFeeInvoice`, for the one-fee panel with void of an off-site payment.
- `listFeeSchedules`, for course fee settings.
- A recent payouts read, for the Payouts page.
- `courseIds` on fee discount codes, and `applyFeeDiscount` from a
  student's Fees tab.
- Whether changing the payout account asks for the password again.

Still to do on the Preview: pay a fee end to end (a guardian test account
and the payment provider's test mode).

## Workspace setup

The students step is already built. Waiting on A (asked 2026-12-06): the
web address (`slug` on `updateWorkspaceProfile`), `Workspace.subjects` for
the subjects step, and `getOnboarding` / `dismissOnboarding` so hiding the
setup list is saved per workspace.

## Look and finish

- The final logo: swap the drawing in `hubFigure` when it arrives.
  [2026-11-24 Nexus UI]
- The command palette icons are still muted; they could take the nav fills.
  [2026-11-22 colour touches]
- Dialogs on the design-system pages keep the old look, because they portal
  outside the `data-ui="revamp"` wrapper. [2026-11-22 page frame step 1]

## Preview rechecks never run

The owner rechecks listed in these HANDOFF entries: colour touches (A to
G), page frame rollout (A to F), AI marking (A to E, needs the AI key on
the Preview), calendar and attendance (A to D), account and privacy
screens (A to C), join requests, page frame step 1, stock covers (6.3),
parent child view (F7), and the legacy shell look.
