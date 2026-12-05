# Contract: the Nexa admin console

Owner: Agent A. Reader: Agent B. Status: **Draft 1, 2026-12-05.** B asks for changes by direct message or an issue labelled `needs-a`; A edits this file.

**Answer first.** Every query and server action the Nexa admin console calls: accounts of every kind, money, and platform operations. Nexa staff are technical, so the shapes carry raw ids, JSON and cursors; B may show them as they are. A owns the code under `src/features/admin/console/**` and the CSV route `src/app/api/admin/export/[kind]/route.ts`. B owns every page under `src/app/dashboard/admin/**`.

The earlier admin calls in [billing.md](billing.md) section 4 (extend trial, comp, tier override, credit note, void, mark paid offsite, refunds, recoveries, discount codes) keep working unchanged; section 7 below lists them so this file is the one index.

## 1. Conventions

- **Queries** are server-only async functions. Call them from server components. Each checks the permission itself and throws `ViewerError("FORBIDDEN")`.
- **Actions** are next-safe-action clients with Zod input. They return `{ data?, serverError?, validationErrors? }`. `serverError` starts with a stable code (`NOT_FOUND`, `FORBIDDEN`, `CONFIRM_MISMATCH`, `CONFLICT`, `INVALID`, `DISABLED`) followed by `: ` and a message an admin can read.
- **Permissions** (from `src/lib/viewer-core.ts`). Every call also needs `platformRole === "NEXA_ADMIN"`, so a Nexa admin who also teaches can use the console in any persona.

  | Level | Permission | Used for |
  | --- | --- | --- |
  | read | `admin.console` | every query and CSV export |
  | write | `admin.console` | changes that can be undone |
  | destructive | `admin.override` and a `confirm` token | changes that can't be undone, or that move money |
  | impersonate | `admin.impersonate` | viewing as someone else |

- **Every action** takes `reason: string` (3 to 500 characters) and writes one `AuditLog` row in the same transaction:
  - `action`: the audit name in each table below;
  - `actorUserId`: the admin;
  - `impersonatorUserId`: null, because admin actions are refused while impersonating;
  - `targetType` and `targetId`;
  - `data`: `{ reason, requestId?, before?, after? }`. `before` and `after` hold the fields the action changed, never secrets.
- **Idempotency.** Actions that create something take an optional `requestId` (a UUID B makes once per form). A repeat with the same `requestId` returns the first result and changes nothing. Actions that set a state (suspend, verify, hold) are idempotent anyway: repeating one returns `{ changed: false }`.
- **Destructive actions** take `confirm: string`. It must equal the target's **confirm token**, or the action fails with `CONFIRM_MISMATCH`. B shows "Type `<token>` to confirm".

  | Target | Confirm token |
  | --- | --- |
  | User | the email, or the username when the email is a placeholder |
  | Workspace | its slug |
  | Platform invoice | its number |
  | Fee invoice | its number |
  | Payment | its reference |
  | Discount code | its code |

  Every row and detail shape below carries `confirmToken`, so B never builds one.
- **Self-protection.** An admin can't suspend, delete, demote, merge, reset 2FA for or impersonate themselves. Acting on another Nexa admin needs `admin.override`. Nobody can impersonate a Nexa admin.
- **Money** is integer cents in ZAR, in fields ending `Cents`. **Dates** are ISO 8601 strings.
- **Pagination.** Lists take `{ cursor?: string; limit?: number }` (default 50, at most 200) and return `{ rows, nextCursor: string | null }`. A cursor is opaque.
- **CSV.** `GET /api/admin/export/<kind>?<the list's filters as query params>` returns `text/csv` with a header row, up to 50,000 rows, for every list marked *CSV*. Needs `admin.console`. Each export writes an `admin.export` audit row with the kind and filters.

## 2. Shared types

```ts
type Id = string;
type Reason = string;            // 3–500 chars
type Confirm = string;           // equals the target's confirmToken
type Page<T> = { rows: T[]; nextCursor: string | null };
type Changed<T = {}> = T & { changed: boolean };

type AccountKind = "student" | "parent" | "tutor" | "staff" | "owner" | "admin";
type AccountStatus = "active" | "suspended" | "deletion_scheduled" | "deleted" | "unverified";
type MembershipRole = "OWNER" | "ADMIN" | "TUTOR";
type LegacyRole = "STUDENT" | "TUTOR" | "ADMIN" | "PARENT";
type PlatformRole = "USER" | "NEXA_ADMIN";

type AuditRow = {
  id: Id; at: string; action: string; targetType: string; targetId: string | null;
  workspaceId: string | null; actor: { id: Id; name: string }; impersonator: { id: Id; name: string } | null;
  data: unknown;                 // JSON, shown raw
};
```

## 3. Accounts

File: queries in `src/features/admin/console/account-queries.ts`, actions in `src/features/admin/console/account-actions.ts`.

### 3.1 Search and the account 360

**`adminSearchUsers(input)`** (read, *CSV* kind `users`)

```ts
input: {
  q?: string;                          // name, email, username or user id
  kind?: AccountKind;                  // derived; see below
  legacyRole?: LegacyRole; platformRole?: PlatformRole;
  workspaceId?: Id; membershipRole?: MembershipRole;
  status?: AccountStatus;
  createdFrom?: string; createdTo?: string;
  lastSignInFrom?: string; lastSignInTo?: string; neverSignedIn?: boolean;
  emailVerified?: boolean; twoFactor?: boolean;
  sort?: "created_desc" | "created_asc" | "name" | "last_sign_in_desc";
  cursor?: string; limit?: number;
}
returns: Page<UserRow>

type UserRow = {
  id: Id; name: string; email: string; emailIsPlaceholder: boolean; username: string | null;
  legacyRole: LegacyRole; platformRole: PlatformRole; kinds: AccountKind[];
  status: AccountStatus; emailVerified: boolean; twoFactorEnabled: boolean;
  createdAt: string; lastSignInAt: string | null;
  workspaces: Array<{ id: Id; name: string; as: "member" | "learner"; role: MembershipRole | null }>;
  suspendedUntil: string | null; deletionDueAt: string | null;
  confirmToken: string;
};
```

`kinds` comes from the tenancy rows, so one person can be several:
- `owner`, `staff` (ADMIN membership) or `tutor` from memberships;
- `student` from learner rows;
- `parent` from active guardianships;
- `admin` from the platform role.

`lastSignInAt` is the newest session's `createdAt`, falling back to the activity log.

**`adminGetAccount({ userId })`** (read): the account 360.

```ts
returns: {
  user: UserRow & {
    image: string | null; roleUnconfirmed: boolean; mustChangePassword: boolean;
    managedByWorkspace: { id: Id; name: string } | null;
    suspension: { at: string; until: string | null; reason: string; by: { id: Id; name: string } } | null;
    deletion: { requestedAt: string; dueAt: string } | null; deletedAt: string | null;
  };
  memberships: Array<{
    id: Id; workspace: { id: Id; name: string; kind: "SOLO" | "ORGANISATION"; billingState: string; suspended: boolean };
    role: MembershipRole; status: "ACTIVE" | "SUSPENDED"; presetRole: string | null;
    customRole: { id: Id; name: string } | null; branchIds: Id[]; teams: Array<{ id: Id; name: string; isLead: boolean }>;
    joinedAt: string;
  }>;
  learners: Array<{
    id: Id; workspace: { id: Id; name: string }; status: string; isMinor: boolean; paymentVisible: boolean;
    enrolments: Array<{ id: Id; courseId: Id; courseTitle: string; status: string; startedAt: string }>;
  }>;
  guardianships: Array<{ id: Id; as: "guardian" | "student"; other: { id: Id; name: string; email: string }; relationship: string; status: string; createdAt: string }>;
  sessions: Array<{ id: Id; createdAt: string; expiresAt: string; ipAddress: string | null; userAgent: string | null; impersonatedBy: { id: Id; name: string } | null }>;
  security: { hasPassword: boolean; providers: string[]; twoFactorEnabled: boolean; twoFactorRows: number };
  audit: AuditRow[];                    // newest 50 where the user is target, actor or impersonator
  money: {
    feeInvoices: Array<{ id: Id; number: string; workspaceId: Id; status: string; totalCents: number; dueAt: string; paidAt: string | null; as: "student" | "payer" }>;
    payments: Array<{ id: Id; reference: string; purpose: string; status: string; amountCents: number; paidAt: string | null; createdAt: string }>;
    aiCredits: Array<{ workspaceId: Id; pool: string; balance: number }>;
    lessonCredits: Array<{ workspaceId: Id; learnerId: Id; balance: number }>;
    ownedWorkspaces: Array<{ id: Id; name: string; billingState: string; openPlatformInvoiceCents: number }>;
  };
};
```

### 3.2 Creating accounts and workspaces

| Action | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminCreateAccount` | `{ kind: "student" \| "parent" \| "tutor" \| "staff" \| "owner" \| "admin"; name; email?: string; username?: string; workspaceId?: Id; membershipRole?: MembershipRole; isMinor?: boolean; sendInvite?: boolean; reason; requestId? }` | `{ userId; signInCode: string \| null; inviteSent: boolean }` | write (`admin` kind: destructive with `confirm` equal to the new email) | `admin.user.create` | Yes, by deleting the account |
| `adminCreateWorkspace` | `{ kind: "SOLO" \| "ORGANISATION"; name; ownerUserId?: Id; owner?: { name; email }; timezone?: string; startTrial?: boolean; reason; requestId? }` | `{ workspaceId; slug; ownerUserId; trialEndsAt: string \| null }` | write | `admin.workspace.create` | Yes, by closing the workspace |
| `adminInviteStaff` | `{ workspaceId; email; role: MembershipRole; presetRole?: string; reason; requestId? }` | `{ inviteId; expiresAt }` | write | `admin.invite.create` | Yes, by cancelling the invite |
| `adminBulkCreateAccounts` | `{ workspaceId; kind: "students" \| "staff" \| "parents"; fileName; csv: string; reason }` | `ImportView` (from `src/features/imports`) | write | `admin.import.create` | Yes, with `undoImport` for 7 days |

Rules:
- **`adminCreateAccount`**
  - `student`: needs `workspaceId` and is created as that workspace's learner (`isMinor` defaults to true). Without an email it gets a username, and `signInCode` is returned once.
  - `tutor`, `staff` and `owner`: need `workspaceId` and become a member as TUTOR, ADMIN or OWNER. When `sendInvite` is true, an invite email goes out instead of a sign-in code.
  - `parent`: a guardian account with no workspace. Link it with `adminLinkGuardian`.
  - `admin`: sets `platformRole = NEXA_ADMIN` and needs `admin.override`.
- **`adminBulkCreateAccounts`** reuses the import engine's importers (`students`, `staff`, `parents`) in the chosen workspace, acting as the admin. The import pages B already has show the preview, and confirm with the existing `confirmImport`.

### 3.3 Suspend, pause and delete

Suspending is the pause. It keeps everything and can be undone. Deleting anonymises the account and **can't be undone: there is no restore after deletion.** Financial records and audit rows stay with the name "Former user".

| Action | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminSuspendUser` | `{ userId; until?: string \| null; reason }` | `Changed<{ suspendedUntil: string \| null; sessionsRevoked: number }>` | write | `admin.user.suspend` | Yes |
| `adminUnsuspendUser` | `{ userId; reason }` | `Changed` | write | `admin.user.unsuspend` | Yes |
| `adminSuspendWorkspace` | `{ workspaceId; reason }` | `Changed` | write | `admin.workspace.suspend` | Yes |
| `adminResumeWorkspace` | `{ workspaceId; reason }` | `Changed` | write | `admin.workspace.resume` | Yes |
| `adminScheduleDeletion` | `{ userId; reason; confirm }` | `{ dueAt: string; alreadyScheduled: boolean }` | destructive | `admin.user.deletion_schedule` | Yes, until `dueAt` |
| `adminCancelDeletion` | `{ userId; reason }` | `Changed` | write | `admin.user.deletion_cancel` | n/a |
| `adminDeleteNow` | `{ userId; reason; confirm }` | `{ deletedAt: string }` | destructive | `admin.user.delete_now` | **No** |

Rules:
- **A suspended user can't sign in.**
  - Every session ends at once.
  - Signing in shows "This account is paused. Contact support."
  - With `until`, the suspension lifts by itself at that time. Nothing runs at that moment: sign-in just starts working again.
  - The account, its memberships and its learner rows stay as they are, so others still see the person in lists.
- **A suspended workspace:**
  - is read-only for everyone in it, like `READ_ONLY` (the viewer's `workspace.readOnly` is true and `workspace.suspended` is true, so B can show its own banner);
  - refuses parent checkout, API keys and webhooks;
  - is skipped by renewals;
  - keeps its `billingState`, and resuming leaves it unchanged.
- **Scheduling a deletion** reuses `requestAccountDeletionFor`:
  - the grace is `DELETION_GRACE_DAYS` (14);
  - sessions end;
  - the person gets the email with a cancel link;
  - a sole owner of a workspace is refused (`CONFLICT`) until ownership moves (3.4).
- **`adminDeleteNow`** runs `anonymiseAccount` at once. It is refused with `DISABLED` while `ACCOUNT_DELETIONS` isn't `1` on that deployment, and refused for a sole owner.

### 3.4 Roles and links

| Action | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminSetPlatformRole` | `{ userId; platformRole: PlatformRole; reason; confirm }` | `Changed` | destructive | `admin.user.platform_role` | Yes |
| `adminSetLegacyRole` | `{ userId; role: LegacyRole; reason }` | `Changed` | write | `admin.user.legacy_role` | Yes |
| `adminSetMembership` | `{ membershipId; role?: MembershipRole; presetRole?: string \| null; customRoleId?: Id \| null; branchIds?: Id[]; status?: "ACTIVE" \| "SUSPENDED"; reason }` | `Changed<{ before; after }>` | write | `admin.membership.update` | Yes |
| `adminSetTeamMembership` | `{ membershipId; teamId; member: boolean; isLead?: boolean; reason }` | `Changed` | write | `admin.team_member.set` | Yes |
| `adminTransferOwnership` | `{ workspaceId; toUserId; demoteFormerTo?: "ADMIN" \| "TUTOR"; reason; confirm }` | `{ ownerUserId; former: Id[] }` | destructive | `admin.workspace.transfer_ownership` | Yes, by transferring back |
| `adminLinkGuardian` | `{ guardianUserId; studentUserId; relationship: "PARENT" \| "GUARDIAN" \| "OTHER"; reason }` | `Changed<{ guardianshipId }>` | write | `admin.guardianship.link` | Yes |
| `adminUnlinkGuardian` | `{ guardianshipId; reason }` | `Changed` | write | `admin.guardianship.unlink` | Yes, by linking again |
| `adminMoveLearner` | `{ learnerId; toWorkspaceId; keepEnrolments: false; reason; confirm }` | `{ learnerId; closedEnrolments: number }` | destructive | `admin.learner.move` | Partly: enrolments must be made again |

Rules:
- **`adminSetPlatformRole`** uses the target's email as `confirm`.
  - Making someone `NEXA_ADMIN` also sets their legacy role to `ADMIN`.
  - Removing it sets the legacy role back to what their tenancy implies: TUTOR with a membership, STUDENT with a learner row, PARENT with a guardianship.
  - An admin can't demote themselves or the last Nexa admin.
- **`adminSetMembership`** checks the preset or custom role exists in that workspace, and that branches belong to it. It never leaves a workspace without an active owner.
- **`adminTransferOwnership`** uses the workspace slug as `confirm`. The new owner gets an OWNER membership (created when missing), every former owner becomes `demoteFormerTo` (default ADMIN), and the subscription's billing email moves to the new owner.
- **`adminLinkGuardian`** creates an ACTIVE guardianship with consent stamped as given by Nexa support.
- **`adminMoveLearner`** uses the student's email as `confirm`. It moves the learner row; enrolments in the old workspace's courses close. Grades and work stay with the courses they belong to. Refused when the student already has a learner row in the target workspace.

### 3.5 Security

| Action | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminForcePasswordReset` | `{ userId; sendEmail: boolean; reason }` | `{ sessionsRevoked: number; emailed: boolean; signInCode: string \| null }` | write | `admin.user.force_password_reset` | No (the old password stops working) |
| `adminRevokeSessions` | `{ userId; sessionId?: Id; reason }` | `{ revoked: number }` | write | `admin.user.revoke_sessions` | No, but harmless |
| `adminResetTwoFactor` | `{ userId; reason; confirm }` | `Changed` | destructive | `admin.user.reset_2fa` | No |
| `adminSetEmailVerified` | `{ userId; verified: boolean; reason }` | `Changed` | write | `admin.user.email_verified` | Yes |
| `adminChangeEmail` | `{ userId; newEmail; markVerified: boolean; notifyOld: boolean; reason; confirm }` | `{ email: string }` | destructive | `admin.user.change_email` | Yes, by changing it back |
| `adminPlanMerge` | `{ keepUserId; mergeUserId }` | `MergePlan` | read | none | n/a |

Rules:
- **`adminForcePasswordReset`** clears the password, ends every session and sets `mustChangePassword`.
  - With `sendEmail` and a real address, the person gets the usual reset email.
  - For an account without a real address, `signInCode` is a new one-time sign-in code, returned once.
- **`adminResetTwoFactor`** removes the 2FA secret and backup codes and ends every session. Owners and Nexa admins are asked to set it up again at their next sign-in.
- **`adminChangeEmail`** uses the current email as `confirm`. It refuses an address already in use, and ends every session. With `notifyOld`, the old address gets a short "your sign-in email changed" email.
- **Merging is a dry run in Draft 1.** `MergePlan` lists, per table, how many rows would move from `mergeUserId` to `keepUserId`, and the conflicts that stop a merge:
  - both accounts are in the same workspace;
  - both are learners in one course;
  - both have a Student or Tutor profile with work;
  - either is a Nexa admin;
  - either is deleted.

  The real merge (`adminMergeAccounts`) comes in Draft 2, after the owner reviews a few real plans.

```ts
type MergePlan = {
  keep: { id: Id; email: string }; merge: { id: Id; email: string };
  moves: Array<{ table: string; rows: number }>;
  conflicts: Array<{ code: string; detail: string }>;
  canMerge: boolean;
};
```

### 3.6 Impersonation

File: `src/features/admin/console/impersonation-actions.ts`.

| Action | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminStartImpersonation` | `{ userId; minutes: number /* 5–60, default 30 */; reason }` | `{ endsAt: string; redirectTo: "/dashboard" }` | impersonate | `admin.impersonation.start` | Yes (stop) |
| `stopImpersonation` | `{}` | `{ redirectTo: "/dashboard/admin/accounts/<userId>" }` | any signed-in session that is impersonating | `admin.impersonation.stop` | n/a |

How it works:
- Starting creates a separate session for the person, marked with the admin's id. It has a hard end (`endsAt`) that is never extended. The admin's own session is kept aside in a cookie and restored by `stopImpersonation`.
- While it runs, `viewer.impersonatedBy` is `{ userId, name, endsAt }`. **B shows a banner on every page** with the person's name, the minutes left and a Stop button that calls `stopImpersonation`.
- **Every server action** run during the session writes an `admin.impersonation.action` audit row (actor: the person; impersonator: the admin; data: the input's field names, never values). Actions that already write their own audit row also stamp `impersonatorUserId`.
- **Refused while impersonating:** password, email and two-factor changes, account deletion, paying (checkout and card changes), creating API keys, and every console action.
- Refused targets: Nexa admins, suspended or deleted accounts, and yourself.
- **When the time runs out**, the person's session ends. The next page load signs the admin back in from the kept cookie, through `GET /api/admin/impersonation/stop`. B's banner can link there too.

## 4. Money

Files: queries in `src/features/admin/console/money-queries.ts`, actions in `src/features/admin/console/money-actions.ts`. The money arithmetic is in `src/features/admin/console/core.ts`; `scripts/check-admin-console.ts` checks it.

### 4.1 Discount codes

| Call | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminSearchDiscountCodes` (query, *CSV* `discount-codes`) | `{ q?; active?: boolean; scope?; cursor?; limit? }` | `Page<DiscountRow>` | read | none | n/a |
| `adminGetDiscountCode` (query) | `{ id }` | `{ code: DiscountRow; redemptions: Page<RedemptionRow> }` | read | none | n/a |
| `adminListRedemptions` (query, *CSV* `redemptions`) | `{ discountCodeId?; workspaceId?; cursor?; limit? }` | `Page<RedemptionRow>` | read | none | n/a |
| `adminCreateDiscountCode` (existing, now also takes `workspaceIds?: Id[]; maxPerWorkspace?: number \| null`) | as billing.md, plus `requestId?` | `{ id }` | write | `billing.discount.create` | Yes (deactivate) |
| `adminUpdateDiscountCode` | `{ id; description?; endsAt?: string \| null; maxRedemptions?: number \| null; maxPerWorkspace?: number \| null; workspaceIds?: Id[]; percentBps?; amountCents?; reason }` | `Changed<{ before; after }>` | write | `admin.discount.update` | Yes |
| `adminDeactivateDiscountCode` (existing) / `adminReactivateDiscountCode` | `{ id; note }` / `{ id; reason }` | `Changed` | write | `billing.discount.deactivate` / `admin.discount.reactivate` | Yes |

```ts
type DiscountRow = {
  id: Id; code: string; description: string; kind: "PERCENT" | "FIXED"; percentBps: number | null; amountCents: number | null;
  scope: "WORKSPACE_BILL" | "TIER" | "ADDON" | "PARENT_INVOICE"; scopeTierKey: string | null; scopeServiceKey: string | null;
  issuerWorkspaceId: Id | null; workspaceIds: Id[]; maxPerWorkspace: number | null;
  startsAt: string; endsAt: string | null; maxRedemptions: number | null; redemptionCount: number; durationPeriods: number | null;
  active: boolean; used: boolean; createdAt: string; confirmToken: string;
};
type RedemptionRow = {
  id: Id; discountCodeId: Id; code: string; workspaceId: Id | null; workspaceName: string | null;
  payerUserId: Id | null; learnerId: Id | null; redeemedAt: string; periodsApplied: number; exhaustedAt: string | null;
  discountedCents: number;            // sum of the invoice lines that carry this code
};
```

Rules:
- **Past redemptions are never rewritten.** Invoices keep the lines they were issued with.
  - Once a code is used (`redemptionCount > 0`), `percentBps` and `amountCents` can't change (`CONFLICT`: make a new code instead).
  - Editing `durationPeriods`, `kind`, `scope` or `code` is never allowed.
  - `maxRedemptions` can't go below `redemptionCount`.
- **`workspaceIds`** limits a code to those workspaces (empty means any). **`maxPerWorkspace`** limits how many redemptions one workspace may make. Both are checked when a code is redeemed.

### 4.2 Platform invoices (workspaces paying Nexa)

| Call | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminListPlatformInvoices` (query, *CSV* `platform-invoices`) | `{ workspaceId?; status?: PlatformInvoiceStatus[]; dunningStage?; issuedFrom?; issuedTo?; overdue?: boolean; cursor?; limit? }` | `Page<PlatformInvoiceRow>` | read | none | n/a |
| `adminGetPlatformInvoice` (existing) | `{ id }` | billing.md 4 | read | none | n/a |
| `adminCreatePlatformInvoice` | `{ workspaceId; dueAt: string; lines: Array<{ description; quantity; unitPriceCents; kind?: "ADDON" \| "CATCH_UP" \| "PASS_THROUGH" }>; discountCodeId?: Id; issue: boolean; reason; requestId? }` | `{ id; number; totalCents; status: "DRAFT" \| "OPEN" }` | write | `admin.platform_invoice.create` | Yes (void) |
| `adminUpdatePlatformInvoice` | `{ id; dueAt?; lines?: same as create; discountCodeId?: Id \| null; reason }` | `{ totalCents; before; after }` | write (DRAFT or OPEN with no payments only) | `admin.platform_invoice.update` | Yes |
| `adminIssuePlatformInvoice` | `{ id; reason }` | `Changed<{ status: "OPEN" }>` | write | `admin.platform_invoice.issue` | Yes (void) |
| `adminVoidPlatformInvoice` (existing; now takes `confirm`) | `{ invoiceId; note; confirm }` | billing.md | destructive | `billing.invoice.void` | No |
| `adminReissuePlatformInvoice` | `{ id; dueAt?; reason; confirm; requestId? }` | `{ voidedId; newId; newNumber }` | destructive | `admin.platform_invoice.reissue` | No (the old one stays void) |
| `adminIssueCreditNote` (existing) | billing.md | billing.md | destructive (no confirm; amount-limited) | `billing.credit_note.issue` | Yes (`adminVoidCreditNote` while OPEN) |
| `adminVoidCreditNote` | `{ id; reason }` | `Changed` | write | `admin.credit_note.void` | No |
| `adminMarkPaidOffsite` (existing) | billing.md | billing.md | destructive | `billing.invoice.mark_paid_offsite` | Yes (`adminVoidOffsitePayment`) |
| `adminVoidOffsitePayment` | `{ offsitePaymentId; reason; confirm /* invoice number */ }` | `{ invoiceStatus }` | destructive | `admin.offsite.void` | No |
| `adminSendPlatformInvoice` | `{ id; to?: string; reason }` | `{ emailId: Id }` | write | `admin.platform_invoice.send` | No (an email went) |

```ts
type PlatformInvoiceRow = {
  id: Id; number: string; workspace: { id: Id; name: string }; status: PlatformInvoiceStatus;
  subtotalCents: number; discountCents: number; creditCents: number; vatCents: number; totalCents: number;
  paidCents: number; balanceCents: number; issuedAt: string; dueAt: string; paidAt: string | null; paidVia: string | null;
  dunningStage: string; attemptCount: number; nextAttemptAt: string | null; confirmToken: string;
};
```

Rules:
- **Totals are computed on the server** with the same arithmetic as renewals: lines, then discount, then credit, then VAT when Nexa is VAT-registered.
- **Editing** replaces only the custom lines (`ADDON`, `CATCH_UP` and `PASS_THROUGH` that the console added). It recomputes the totals and is refused once a payment or offsite payment exists.
- **Re-issuing** voids the invoice and creates a fresh copy with the same lines and a new number.
- **Sending** emails the invoice to the subscription's billing email, or to `to`. Off production, only the owner's inbox is reached.

### 4.3 Parent fee invoices (across workspaces)

| Call | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminListFeeInvoices` (query, *CSV* `fee-invoices`) | `{ workspaceId?; status?: FeeInvoiceStatus[]; studentUserId?; payerUserId?; payoutAccountId?; dueFrom?; dueTo?; overdue?: boolean; cursor?; limit? }` | `Page<FeeInvoiceRow>` | read | none | n/a |
| `adminGetFeeInvoice` (query) | `{ id }` | `FeeInvoiceRow & { lines; allocations; refunds; offsitePayments; audit: AuditRow[] }` | read | none | n/a |
| `adminVoidFeeInvoice` | `{ id; reason; confirm }` | `Changed` | destructive (OPEN or DRAFT, unpaid) | `admin.fee_invoice.void` | No |
| `adminAdjustFeeInvoice` | `{ id; lines?: Array<{ description; quantity; unitAmountCents }>; dueAt?; reason }` | `{ totalCents; before; after }` | write (DRAFT or OPEN, unpaid) | `admin.fee_invoice.adjust` | Yes |
| `adminRefundFeeInvoice` (existing) | `{ invoiceId; amountCents?; reason; confirm }` | billing.md | destructive | `billing.fee_invoice.refund` | No |
| `adminMarkFeeInvoicePaidOffsite` | `{ id; method: "CASH" \| "EFT" \| "OTHER"; amountCents; receivedOn; reference?; reason; confirm }` | `{ status: "PAID" }` | destructive | `admin.fee_invoice.mark_paid_offsite` | Yes (`adminVoidOffsitePayment`) |

```ts
type FeeInvoiceRow = {
  id: Id; number: string; workspace: { id: Id; name: string }; status: string;
  student: { id: Id; name: string }; payer: { id: Id; name: string } | null; payoutAccountId: Id;
  subtotalCents: number; discountCents: number; totalCents: number; refundedCents: number;
  issuedAt: string; dueAt: string; paidAt: string | null; paidVia: string | null; confirmToken: string;
};
```

### 4.4 Refunds and recoveries

| Call | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminListPayments` (query, *CSV* `payments`) | `{ purpose?; status?; workspaceId?; payerUserId?; from?; to?; q? /* reference */; cursor?; limit? }` | `Page<PaymentRow>` | read | none | n/a |
| `adminGetPayment` (query) | `{ id }` | `PaymentRow & { allocations; refunds; events: ProviderEventRow[]; recoveryDeductions }` | read | none | n/a |
| `adminRefundPayment` (existing; now takes `confirm`) | `{ paymentId; amountCents?; reason; confirm }` | billing.md | destructive | `billing.payment.refund` | No |
| `adminListRefunds` (query, *CSV* `refunds`) | `{ status?; from?; to?; workspaceId?; cursor?; limit? }` | `Page<RefundRow>` | read | none | n/a |
| `adminListPayoutRecoveries` (existing) | billing.md | billing.md | read | none | n/a |
| `adminWaiveRecovery`, `adminHoldRecovery`, `adminSettleRecoveryOffsite` (existing) | billing.md | billing.md | destructive | `billing.recovery.*` | No |

```ts
type PaymentRow = {
  id: Id; reference: string; purpose: string; status: string; amountCents: number; feeCents: number | null; commissionCents: number;
  refundedCents: number; refundableCents: number; workspaceId: Id | null; payer: { id: Id; name: string } | null;
  platformInvoiceId: Id | null; channel: string | null; paidAt: string | null; createdAt: string; confirmToken: string;
};
type RefundRow = { id: Id; paymentId: Id; reference: string; amountCents: number; commissionReturnedCents: number; reason: string; status: string; requestedBy: { id: Id; name: string }; createdAt: string; processedAt: string | null; recovery: { id: Id; status: string; amountCents: number } | null };
```

- A partial refund is any `amountCents` up to `refundableCents`, which is the amount less what is already refunded.
- A refund on a parent payment opens a payout recovery for each payee's share, as today.

### 4.5 Payouts

| Call | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminListPayoutAccounts` (query, *CSV* `payout-accounts`) | `{ status?; held?: boolean; workspaceId?; cursor?; limit? }` | `Page<PayoutAccountRow>` | read | none | n/a |
| `adminHoldPayoutAccount` | `{ payoutAccountId; until?: string \| null; reason }` | `Changed` | write | `admin.payout.hold` | Yes |
| `adminReleasePayoutAccount` | `{ payoutAccountId; reason }` | `Changed` | write | `admin.payout.release` | Yes |

```ts
type PayoutAccountRow = {
  id: Id; workspace: { id: Id; name: string }; membershipId: Id | null; businessName: string; bankName: string; accountNumberLast4: string;
  status: "PENDING" | "ACTIVE" | "DISABLED"; verifiedAt: string | null;
  hold: { at: string; until: string | null; reason: string } | null;
  openRecoveriesCents: number; collected30dCents: number; createdAt: string;
};
```

While a hold is on, card checkout refuses invoices payable to that account ("This tutor can't take card payments right now"). Offsite payments still work. A hold with `until` lifts by itself at that time.

### 4.6 Pricing

| Call | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminListTiers` (query) | `{}` | `Array<{ id; key; rank; name; priceCents; aiMarksPerStudent; activeFrom; activeTo; current: boolean }>` | read | none | n/a |
| `adminAddTierPrice` | `{ key: TierKey; priceCents; aiMarksPerStudent; name?; activeFrom: string /* future */; reason; confirm /* "<KEY> <priceCents>" */ }` | `{ id; closedId: Id \| null }` | destructive | `admin.tier.add` | No: add another row to change it |
| `adminSetUsageCap` | `{ workspaceId; meter; limitQuantity: number \| null; hardStop?: boolean; reason }` | `Changed` | write | `admin.usage_cap.set` | Yes |
| `adminGrantAiCredits` (existing) | see `workspace-actions.ts` | | write | `ai.credits.grant` | Yes (negative grant) |
| `adminOverrideCourseTier` (existing) | billing.md | | write | `billing.tier.override` | Yes |

- **Tier rows are never edited.** `adminAddTierPrice` inserts a row starting at `activeFrom`, which must be in the future, and sets `activeTo` on the row it replaces. A null `limitQuantity` removes the cap.
- **The confirm token for a new price is typed by the admin.** It is the tier key, a space and the new price in cents, for example `PLUS 14900`, so a slip in the amount fails.

### 4.7 Reconciliation and money views

All read, all *CSV* (kind in brackets).

| Query | Input | Returns |
| --- | --- | --- |
| `adminReconcile` (`reconcile`) | `{ from; to; purpose?; onlyMismatches?: boolean; cursor?; limit? }` | `Page<{ payment: PaymentRow; allocatedCents: number; providerEvents: number; lastEventType: string \| null; problems: string[] }>` |
| `adminMrr` | `{ months?: number /* default 12 */ }` | `{ series: Array<{ month: string; mrrCents: number; workspaces: number; newCents: number; churnedCents: number }>; currentCents: number }` |
| `adminCollections` (`collections`) | `{ from; to; groupBy: "day" \| "month" }` | `Array<{ bucket: string; platformCents: number; feesCents: number; commissionCents: number; refundsCents: number; offsiteCents: number }>` |
| `adminFailedPayments` (`failed-payments`) | `{ from?; to?; purpose?; cursor?; limit? }` | `Page<PaymentRow & { lastError: string \| null }>` |
| `adminDunningQueue` (`dunning`) | `{ stage?: DunningStage; cursor?; limit? }` | `Page<PlatformInvoiceRow & { workspaceBillingState: string; nextStepAt: string \| null }>` |
| `adminListProviderEvents` (`provider-events`) | `{ status?; type?; reference?; from?; to?; cursor?; limit? }` | `Page<ProviderEventRow>` |

```ts
type ProviderEventRow = { id: Id; provider: string; type: string; reference: string | null; status: string; attempts: number; error: string | null; receivedAt: string; processedAt: string | null; payload: unknown };
```

- **Reconciliation `problems`:**
  - `UNALLOCATED`: a succeeded parent payment whose allocations don't add up to its amount;
  - `NO_EVENT`: a succeeded payment with no provider event;
  - `EVENT_FAILED`: a failed event for that reference;
  - `STATUS_MISMATCH`: a paid invoice with a failed payment, or the reverse;
  - `REFUND_PENDING_7D`: a refund still pending after 7 days.
- **MRR** is the sum of paid platform invoices' totals per 30-day period, put in the month they were paid. Comped workspaces count 0.

`adminRetryProviderEvent({ id, reason })` (write, audit `admin.provider_event.retry`) runs a FAILED event through the webhook handler again. It is idempotent: the handler dedupes.

## 5. Platform operations

Files: queries in `src/features/admin/console/ops-queries.ts`, actions in `src/features/admin/console/ops-actions.ts`.

| Call | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminServiceCatalogue` (query) | `{}` | `{ rows: Array<{ key; inCode: boolean; inTable: boolean; drift: string[]; code: {...} \| null; table: {...} \| null }>; driftCount: number }` | read | none | n/a |
| `adminListEmails` (query, *CSV* `emails`) | `{ status?; template?; to?; workspaceId?; userId?; from?; to?; cursor?; limit? }` | `Page<{ id; to: string; template; category; priority; status; attempts; lastError; createdAt; sentAt; nextAttemptAt }>` | read | none | n/a |
| `adminResendEmail` | `{ id; reason }` | `{ newId: Id }` | write | `admin.email.resend` | No (an email went) |
| `adminSuppressEmail` | `{ id; reason }` | `Changed` | write (QUEUED or FAILED only) | `admin.email.suppress` | Yes (resend) |
| `adminJobHealth` (query) | `{}` | `Array<{ job; schedule; lastRunAt; lastOk: boolean \| null; lastError: string \| null; runs24h: number; failures24h: number; overdue: boolean }>` | read | none | n/a |
| `adminListJobRuns` (query, *CSV* `job-runs`) | `{ job?; ok?: boolean; cursor?; limit? }` | `Page<{ id; job; trigger; startedAt; finishedAt; ok; error; result: unknown }>` | read | none | n/a |
| `adminListWebhookDeliveries` (query, *CSV* `webhook-deliveries`) | `{ workspaceId?; endpointId?; status?; event?; cursor?; limit? }` | `Page<{ id; endpoint: { id; url; workspaceId }; event; status; attempts; lastStatus; lastError; createdAt; deliveredAt; nextAttemptAt }>` | read | none | n/a |
| `adminRetryWebhookDelivery` | `{ id; reason }` | `Changed` | write | `admin.webhook.retry` | n/a |
| `adminListRateLimits` (query) | `{ q?: string; limit? }` | `Array<{ key; count; lastRequestAt }>` (sign-in limits) and `Array<{ apiKeyId; prefix; workspaceId; minuteCount; minuteStart }>` (API) | read | none | n/a |
| `adminClearRateLimit` | `{ key; reason }` | `Changed` | write | `admin.rate_limit.clear` | n/a |
| `adminQueryAudit` (query, *CSV* `audit`) | `{ action?: string /* prefix, e.g. "admin.user." */; actorUserId?; impersonatorUserId?; workspaceId?; targetType?; targetId?; from?; to?; cursor?; limit? }` | `Page<AuditRow>` | read | none | n/a |

- **The service catalogue compares** the `Service` table with the catalogue in code (`src/features/billing/catalogue.ts`, the same source `scripts/seed-billing.ts` reads). `drift` names each field that differs: `name`, `kind`, `tier`, `status`, `meter` or `unitPriceCents`. Code wins: fix drift with `npx tsx scripts/seed-billing.ts`, not from the console.
- **Email addresses** in the email list are shown in full to Nexa admins, as on the account page.
- **The audit query** never returns secrets, because audit rows hold none.

## 6. What B builds

Suggested pages, all under `/dashboard/admin` (the routes are B's choice):

| Page | Calls |
| --- | --- |
| Accounts | `adminSearchUsers`, and the CSV export |
| Account | `adminGetAccount`, and the actions in sections 3.3 to 3.6 |
| New account or workspace | section 3.2 |
| Workspaces | `adminListWorkspaceBilling` (existing), plus suspend and resume |
| Money tabs | invoices, fee invoices, payments, refunds, payouts, discount codes, pricing, and reconciliation (section 4) |
| Operations tabs | services, emails, jobs, webhooks, rate limits, and audit (section 5) |
| Impersonation banner | in the dashboard shell, from `viewer.impersonatedBy` |

## 7. Existing admin calls (unchanged)

From `src/features/admin/billing-actions.ts`, `billing-queries.ts` and `workspace-actions.ts`. They are listed in billing.md section 4:

- actions:
  - `adminExtendTrial`, `adminSetComp`, `adminOverrideCourseTier`;
  - `adminIssueCreditNote`, `adminVoidPlatformInvoice`, `adminMarkPaidOffsite`;
  - `adminRefundPayment`, `adminRefundFeeInvoice`;
  - `adminWaiveRecovery`, `adminHoldRecovery`, `adminSettleRecoveryOffsite`;
  - `adminCreateDiscountCode`, `adminDeactivateDiscountCode`;
  - `adminSwitchTeachingOn`, `adminGrantAiCredits`;
- queries:
  - `adminListWorkspaceBilling`, `adminGetWorkspaceBilling`, `adminGetPlatformInvoice`;
  - `adminListDiscountCodes`, `adminListPayoutRecoveries`;
  - `adminGetPaymentVolume`, `adminRetentionPreview`.

Draft 1 adds the optional `confirm` to the destructive ones above. It becomes required in Draft 2, once B's screens send it.

## 8. Changes

- **Draft 1 (2026-12-05).** First version. The migration `48_admin_console` adds:
  - `User`: `suspendedAt`, `suspendedUntil`, `suspendReason`, `suspendedById`;
  - `Workspace`: `suspendedAt`, `suspendReason`, `suspendedById`;
  - `PayoutAccount`: `holdAt`, `holdUntil`, `holdReason`;
  - `DiscountCode`: `workspaceIds`, `maxPerWorkspace`.
