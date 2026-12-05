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

- Assignment marking keeps its own flow; it has only the saving indicator,
  not the shared marking layout. [2026-11-24 Nexus UI]
- Parents don't get the topic map or the class page. [2026-11-24 Nexus UI]
- Support staff and executives have no read-only course pages
  (`content.view`); they only read the gradebook. [2026-11-23 roles]
- Search covers only the courses a user teaches (`searchAsTutor`), not
  every course an owner can see. [2026-11-21 owner course access]
- Maths in students' short answers. It needs a decision on how a maths
  answer is stored and compared; raised with the owner. [2026-11-20 maths
  input]
- Test runner: question flags are per browser (showing them to the tutor
  needs a field on the submission), and pressing Alt+↓ twice during a save
  moves one question. [2026-11-20 test runner]
- Pro lockdown should hide the runner strip (`PageFrame type="runner"`
  drops the header) once A adds a lockdown flag to tests. [2026-11-22 page
  frame]
- Move the assignment page off the events context, then ask A to retire
  `/api/events` (it is still there). [2026-11-22 calendar]
- Tutor messages for parents, once A's messaging is ready. [2026-11-20
  parent child view]

## Fees and payouts

- Limit a fee discount code to some courses (A's action has no courses
  field), and apply a code to one student from their Fees tab
  (`applyFeeDiscount`, not built by A). [2026-11-20 fee codes]
- Owner screens for fee discount codes, if still missing. [2026-11-20 fees
  pay]
- An adult student with visible fees who also has a guardian can open the
  Fees page but gets no sidebar link (no `fees.pay`). [2026-11-20 fees pay]
- Pay a fee end to end on the Preview (a guardian test account and the
  payment provider's test mode). [2026-11-20 fees pay]
- Fees part 1 leftovers: course fee settings, the one-fee panel with void
  of an off-site payment, and each fee's course and student link in the
  table. Check what A has since added. [2026-11-20 fees]
- Payouts: the tutors table can't name the tutor, "Recent payouts" has no
  query, and changing the account doesn't ask for the password again.
  [2026-11-20 payouts]
- Refund form: admins type a fee invoice id; the console's fee invoice
  search may now cover this. [2026-11-20 refund recovery]

## Workspace setup

- The subjects and students steps, the web address on the business step,
  and a real dismiss for the setup checklist, all waiting on A's actions.
  [2026-11-20 onboarding]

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
