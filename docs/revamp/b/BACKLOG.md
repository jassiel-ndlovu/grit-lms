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

Owner's decisions, 2026-12-06:
- Maths in short answers: done. Students get "Insert maths" (as in
  essays), the answer is still compared exactly with the key, and the key
  field tells the tutor to check answers with maths themselves. Comparing
  maths by value comes later.
- Parents and the class page: dropped; parents have the topic map.
- Showing the tutor which questions a student flagged: not wanted for now.
  Flags are for the student. No `flaggedQuestionIds` column.
- `/api/events` and the other old routes are retired.
- Tutor-to-parent messages: on hold.
- Test lockdown: later; Nexa can't fully support it yet.

## Fees and payouts

Done on 2026-12-06, the last part on A's #305 (`revamp/a-fees-setup-server`):
- adult students who see their own fees get the Fees link;
- admins refund a fee invoice from its console page;
- the fees list shows each fee's course, and links to the student and to
  the fee's own page (`/dashboard/fees/[id]`: lines, card and cash
  payments with undo, refunds, Apply a discount code);
- Fee settings (`/dashboard/fees/settings`) lists and edits each course's
  price;
- discount codes can be limited to some courses;
- Payouts names each tutor's account, lists recent payouts, and asks for
  the password to change an account.

Still to do on the Preview (owner: later): pay a fee end to end, as a
parent with the payment provider's test card.

## Workspace setup

Done on 2026-12-06 on A's #305: the web address on the business step, an
optional subjects step, and the home page's setup list saved as hidden for
the workspace. The list shows on a trial workspace (checked as Thandi).

Still to do on the Preview (owner: later): "Hide the setup list" on a
trial workspace, and that it stays hidden after a reload.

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
