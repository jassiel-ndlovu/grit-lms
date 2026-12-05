# Contract: the Nexa admin console

Owner: Agent A. Reader: Agent B. Status: **Draft 2.5, 2026-12-05.** Sections 1 to 7 are what ships in batch 1 (Draft 1.1, with what B and A agreed by message). Section 8 adds the owner's 14 additions and the order they ship in. B asks for changes by direct message or an issue labelled `needs-a`; A edits this file.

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

- **Every action** takes `reason: string` (3 to 500 characters), returns `auditId` (null when nothing changed), and writes one `AuditLog` row in the same transaction:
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
  workspaceId: string | null; workspaceName: string | null;
  actor: { id: Id; name: string }; impersonator: { id: Id; name: string } | null;
  reason: string | null;         // data.reason, or data.note for older rows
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
    id: Id; workspace: { id: Id; name: string; kind: "SOLO" | "ORGANISATION"; billingState: string; suspended: boolean; confirmToken: string /* slug */ };
    soleOwner: boolean;             // the only active OWNER: transfer ownership before deleting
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

**`adminSearchWorkspaces(input)`** (read, *CSV* kind `workspaces`)

```ts
input: { q?: string /* name, slug or id */; kind?: "SOLO" | "ORGANISATION"; state?: BillingState; tier?: TierKey; suspended?: boolean; cursor?; limit? }
returns: Page<{ id; slug; name; kind; state: BillingState; suspendedAt: string | null; ownerEmail: string | null; members: number; students: number; createdAt: string; confirmToken: string }>
```

**`adminGetWorkspace({ workspaceId })`** (read): the workspace 360. `{ workspace: { ...; suspended: { at; reason; byId } | null }, owners, members, courses: Array<{ id; title; tier; override; activeStudents }>, billing /* adminGetWorkspaceBilling */, payoutAccounts: PayoutAccountRow[], usageCaps: Array<{ meter; limitQuantity; hardStop; source; usedThisPeriod }>, aiCredits: { balance; ledger /* newest 20 */ }, audit: AuditRow[] /* newest 50 */ }`.

**`adminPlatformKpis()`** (read): the home tiles. Accounts by kind, new accounts in 7 days, workspaces by billing state and suspended, MRR, collected in 30 days, failed payments in 7 days (count and cents), overdue cents, open support, new enquiries in 7 days, and email, job, webhook and provider-event failures in 24 hours.

**`adminAuditActions()`** (read): every distinct audit `action`, for the audit filter.

### 3.2 Creating accounts and workspaces

| Action | Input | Returns | Level | Audit | Reversible |
| --- | --- | --- | --- | --- | --- |
| `adminCreateAccount` | `{ kind: "student" \| "parent" \| "tutor" \| "staff" \| "owner" \| "admin"; name; email?: string; username?: string; workspaceId?: Id; membershipRole?: MembershipRole; isMinor?: boolean; sendInvite?: boolean; reason; requestId? }` | `{ userId: Id \| null /* null when an invite went instead */; signInCode: string \| null; inviteSent: boolean }` | write (`admin` kind: destructive with `confirm` equal to the new email) | `admin.user.create` | Yes, by deleting the account |
| `adminCreateWorkspace` | `{ kind: "SOLO" \| "ORGANISATION"; name; ownerUserId?: Id; owner?: { name; email }; timezone?: string; startTrial?: boolean; reason; requestId? }` | `{ workspaceId; slug; ownerUserId; signInCode: string \| null /* new owner only */; trialEndsAt: string \| null }` | write | `admin.workspace.create` | Yes, by closing the workspace |
| `adminInviteStaff` | `{ workspaceId; email; role: "ADMIN" \| "TUTOR" /* owners: adminTransferOwnership */; presetRole?: string; reason; requestId? }` | `{ inviteId; expiresAt }` | write | `admin.invite.create` | Yes, by cancelling the invite |
| `adminBulkCreateAccounts` | `{ workspaceId; kind: "students" \| "staff"; fileName; csv: string; reason }` | `ImportView` (from `src/features/imports`) | write | `admin.import.create` | Yes, with `undoImport` for 7 days |

Rules:
- **`adminCreateAccount`**
  - `student`: needs `workspaceId` and is created as that workspace's learner (`isMinor` defaults to true). Without an email it gets a username, and `signInCode` is returned once.
  - `tutor`, `staff` and `owner`: need `workspaceId` and become a member as TUTOR, ADMIN or OWNER. When `sendInvite` is true, an invite email goes out instead of a sign-in code.
  - `parent`: a guardian account with no workspace. Link it with `adminLinkGuardian`.
  - `admin`: sets `platformRole = NEXA_ADMIN` and needs `admin.override`.
- **`adminBulkCreateAccounts`** reuses the import engine's importers (`students`, `staff`; parents come with students) in the chosen workspace, acting as the admin. The import pages B already has show the preview, and confirm with the existing `confirmImport`.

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
| `adminMoveLearner` | `{ learnerId; toWorkspaceId; keepEnrolments: false; reason; confirm }` | `{ learnerId /* the new learner row */; closedEnrolments: number }` | destructive | `admin.learner.move` | Partly: enrolments must be made again |

Rules:
- **`adminSetPlatformRole`** uses the target's email as `confirm`.
  - Making someone `NEXA_ADMIN` also sets their legacy role to `ADMIN`.
  - Removing it sets the legacy role back to what their tenancy implies: TUTOR with a membership, STUDENT with a learner row, PARENT with a guardianship.
  - An admin can't demote themselves or the last Nexa admin.
- **`adminSetMembership`** checks the preset or custom role exists in that workspace, and that branches belong to it. It never leaves a workspace without an active owner.
- **`adminTransferOwnership`** uses the workspace slug as `confirm`. The new owner gets an OWNER membership (created when missing), every former owner becomes `demoteFormerTo` (default ADMIN), and the subscription's billing email moves to the new owner.
- **`adminLinkGuardian`** creates an ACTIVE guardianship with consent stamped as given by Nexa support.
- **`adminMoveLearner`** uses the student's email as `confirm`. It creates a learner row in the target workspace and archives the old one, so fees, bookings and reports stay with the workspace they belong to; enrolments in the old workspace's courses are dropped. Grades and work stay with the courses they belong to. Refused when the student already has a learner row in the target workspace.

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
| `adminSendPlatformInvoice` | `{ id; to?: string; reason }` | `{ emailId: Id \| null; recipients: number }` | write | `admin.platform_invoice.send` | No (an email went) |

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
- **Numbers.** Every platform invoice, renewal or console-made, takes the next number in one sequence, `NX-<year>-<6 digits>`, given in the same transaction that creates the invoice. Invoices are voided, never deleted, so the sequence has no gaps. A console-made invoice has `consoleMade: true`; paying it opens no billing period, applies no credit and uses up no discount period.
- **Editing** is only for console-made invoices. A renewal is corrected with a credit note, or voided and re-issued.
- **Re-issuing** voids the invoice and creates a fresh copy with the same lines, period, seat charges and applied credit notes, and the next number.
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
| `adminServiceDrift` (query) | `{}` | `{ items: Array<{ key; code: ServiceFields \| null; db: ServiceFields \| null; differs: string[] }>; fix: string }` (only rows that differ) | read | none | n/a |
| `adminListEmails` (query, *CSV* `emails`) | `{ status?; template?; to?; workspaceId?; from?; until?; cursor?; limit? }` | `Page<{ id; at; to; template; category; priority; status; attempts; nextAttemptAt; sentAt; lastError; workspaceId; userId }>` (never the email's data) | read | none | n/a |
| `adminEmailHealth` (query) | `{}` | `{ last24h: Partial<Record<status, number>>; oldestQueuedAt: string \| null }` | read | none | n/a |
| `adminResendEmail` | `{ id; reason }` | `{ outcome: "sent" \| "retrying" \| "failed" \| "suppressed" \| "skipped" }` | write (not sign-in mail) | `admin.email.resend` | No (an email went) |
| `adminSuppressEmail` | `{ id; reason }` or `{ to: email; reason }` | `{ suppressed: number }` | write (QUEUED or FAILED; by address: everything QUEUED to it) | `admin.email.suppress` | Yes (resend) |
| `adminJobHealth` (query) | `{}` | `Array<{ job; path; schedule; staleAfterMinutes; lastRunAt; lastOkAt; lastError; runs24h; failures24h; stale: boolean }>` | read | none | n/a |
| `adminListJobRuns` (query, *CSV* `job-runs`) | `{ job?; ok?: boolean; cursor?; limit? }` | `Page<{ id; job; trigger; startedAt; finishedAt; ok; error; result: unknown }>` | read | none | n/a |
| `adminListWebhookDeliveries` (query, *CSV* `webhook-deliveries`) | `{ workspaceId?; endpointId?; status?; cursor?; limit? }` | `Page<{ id; at; event; status; attempts; nextAttemptAt; lastStatus; lastError; deliveredAt; endpoint: { id; url; active; disabledReason }; workspaceId }>` | read | none | n/a |
| `adminRetryWebhookDelivery` | `{ id; reason }` | `{ status: "PENDING" }` (FAILED only; the endpoint must be on) | write | `admin.webhook.retry` | n/a |
| `adminListRateLimits` (query) | `{ q?; withinMinutes?: number /* default 60 */; limit? }` | `Array<{ id; key; count; lastRequestAt }>` (sign-in throttling rows, busiest first) | read | none | n/a |
| `adminClearRateLimit` | `{ id; reason }` | `Changed` | write | `admin.rate_limit.clear` | n/a |
| `adminQueryAudit` (query, *CSV* `audit`) | `{ action?: string /* prefix, e.g. "admin.user." */; actorUserId?; impersonatorUserId?; workspaceId?; targetType?; targetId?; from?; to?; cursor?; limit? }` | `Page<AuditRow>` | read | none | n/a |

- **The service catalogue compares** the `Service` table with the catalogue in code (`src/features/billing/catalogue.ts`, the same source `scripts/seed-billing.ts` reads). `differs` names each field that differs (`name`, `kind`, `tier`, `status`, `meter`), or says the key is missing on one side. Code wins: fix drift with `npx tsx scripts/seed-billing.ts`, not from the console.
- **Email addresses** in the email list are shown in full to Nexa admins, as on the account page. Sign-in emails can't be resent, because their link is removed once sent; the person asks for a new one.
- **The audit query** never returns secrets, because audit rows hold none.

## 6. What B builds

B's routes, all under `/dashboard/admin` (B's IA note): `search`, `accounts[/id]`, `workspaces[/id]`, `money/*`, `ops/*` and `audit`. `/dashboard/manage-users` redirects to `accounts`. The admin home is the dashboard for the admin persona and uses `adminPlatformKpis`.

| Page | Calls |
| --- | --- |
| Accounts and account | `adminSearchUsers`, `adminGetAccount`, sections 3.2 to 3.6 |
| Workspaces and workspace | `adminSearchWorkspaces`, `adminGetWorkspace`, suspend and resume, `adminSetUsageCap` |
| Money | section 4 |
| Operations | section 5 |
| Audit | `adminQueryAudit`, `adminAuditActions`; each record's audit tab filters by `targetType` and `targetId` |
| Impersonation banner | in the dashboard shell, from `viewer.impersonatedBy` (`src/components/admin/impersonation-banner.tsx`, B's) |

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

Draft 1 adds the optional `confirm` to `adminVoidPlatformInvoice`, `adminRefundPayment` and `adminRefundFeeInvoice`; when sent, it is checked. It becomes required in batch 2, once B's screens send it.

## 8. Draft 2: the owner's additions

The owner asked for all 14 items below on 2026-12-05. Each ships in a batch of its own pull request, accounts and money first. Every mutation in them follows section 1: a `reason`, one `AuditLog` row, `auditId` back, and the permission named in its table. Schema changes are additive migrations. Production `migrate deploy` waits for the owner's OK each time.

| Batch | Items | Migration |
| --- | --- | --- |
| 1 (this contract's first PR) | sections 3 to 5 | `48_admin_console` |
| 2: console security | 8.1 staff roles and two-person approval, 8.2 admin sign-in rules, global search, `dryRun` previews | `49_admin_staff` |
| 3: books | 8.7 closed periods, 8.8 VAT and tax invoices, 8.5 settlement reconciliation, 8.6 revenue metrics | `50_admin_books` |
| 4: usage | 8.3 workspace caps, 8.11 AI usage and cost, 8.4 feature flags | `51_admin_usage` |
| 5: trust and safety | 8.10 abuse and rate limits, 8.9 announcements | `52_admin_safety` |
| 6: privacy and support | 8.12 data requests, 8.13 retention and legal holds, 8.14 support | `53_admin_privacy` |

Names, shapes and rules below are Draft 2. A finalises each batch's details in the PR that builds it, and tells B what changed.

### 8.0 Conventions added in batch 2

- **Previews.** Every destructive action accepts `dryRun: true`. It changes nothing and returns `Preview`; B shows it as "What changes". Approval requests (8.1) store the preview so the second admin sees the same thing.

  ```ts
  type Preview = { changes: Array<{ label: string; before: unknown; after: unknown }>; undoable: boolean; undoHint?: string; confirmText?: string; warnings: string[]; needsApproval: boolean };
  ```

- **`confirm` becomes required** on `adminVoidPlatformInvoice`, `adminRefundPayment` and `adminRefundFeeInvoice`.
- **`adminSearch({ q, kinds? })`** (read). Returns `Array<{ kind: "user" | "workspace" | "platformInvoice" | "feeInvoice" | "payment" | "code" | "course"; id; title; subtitle; href }>`, at most 30. It matches ids exactly, emails, names and slugs by prefix, invoice numbers and payment references exactly. B uses it for the search page and the command palette.
- **New error codes:** `REAUTH_REQUIRED`, `IP_NOT_ALLOWED`, `APPROVAL_REQUIRED`, `PERIOD_CLOSED`, `LEGAL_HOLD`.

### 8.1 Nexa staff roles and two-person approval

**Roles.** `User.nexaStaffRole: "SUPPORT" | "FINANCE" | "ENGINEERING" | "SUPER_ADMIN" | null`. It only counts with `platformRole = NEXA_ADMIN`. Null on a Nexa admin means `SUPER_ADMIN`, so today's admins keep what they have and no backfill is needed. Each role grants admin permissions; `src/lib/viewer-core.ts` adds them to `viewer.permissions`, and every console call names the one it needs instead of the level in section 1.

| Permission | Lets an admin | SUPPORT | FINANCE | ENGINEERING | SUPER_ADMIN |
| --- | --- | :-: | :-: | :-: | :-: |
| `admin.console` | read everything, export CSV | ✓ | ✓ | ✓ | ✓ |
| `admin.accounts` | create, suspend, roles, links, email, password reset, sessions | ✓ | | | ✓ |
| `admin.security` | reset 2FA, change email, lock and unlock | ✓ | | | ✓ |
| `admin.impersonate` | view as someone | ✓ | | ✓ | ✓ |
| `admin.money` | invoices, codes, credit notes, offsite payments, holds, caps | | ✓ | | ✓ |
| `admin.refund` | refunds and recoveries | | ✓ | | ✓ |
| `admin.pricing` | tier prices, VAT settings, closing a period | | ✓ | | ✓ |
| `admin.ops` | email, webhooks, jobs, rate limits, flags, announcements | | | ✓ | ✓ |
| `admin.delete` | schedule deletion, delete now, data requests, retention | ✓ (schedule only) | | | ✓ |
| `admin.merge` | merge accounts, move learners, transfer ownership | | | | ✓ |
| `admin.staff` | set staff roles, legal holds, reopen a period | | | | ✓ |
| `admin.approve` | approve another admin's request | ✓ | ✓ | ✓ | ✓ |

`admin.override` stays as the name for "may act on another Nexa admin", and only SUPER_ADMIN has it. A role change is `adminSetStaffRole({ userId; role; reason; confirm /* their email */ })` (`admin.staff`, audit `admin.staff.role`). An admin can't change their own role, and the last SUPER_ADMIN can't be demoted.

**Two-person approval.** These actions need a second admin:
- `adminDeleteNow`;
- `adminMergeAccounts` (the real merge arrives in batch 2 with this gate);
- `adminTransferOwnership`;
- refunds (`adminRefundPayment`, `adminRefundFeeInvoice`) above `refundApprovalCents`. The default is R5,000; it is set in the `AdminSettings` row by `adminSetAdminSettings` (`admin.staff`).

Calling one of these without an `approvalId` stores the request and returns `{ pending: true; approvalId; expiresAt }`. Nothing else happens. The model is:

```prisma
model AdminApproval {
  id            String   @id @default(cuid())
  action        String   // e.g. "adminDeleteNow"
  input         Json     // the validated input, confirm included; never secrets
  preview       Json     // the Preview at request time
  targetType    String
  targetId      String?
  workspaceId   String?
  requestedById String
  reason        String   @db.VarChar(500)
  status        AdminApprovalStatus @default(PENDING) // PENDING APPROVED REJECTED CANCELLED EXPIRED EXECUTED FAILED
  decidedById   String?
  decidedAt     DateTime?
  decisionNote  String?  @db.VarChar(500)
  expiresAt     DateTime // 24 hours after the request
  executedAt    DateTime?
  result        Json?
  error         String?  @db.VarChar(500)
  createdAt     DateTime @default(now())
  @@index([status, expiresAt])
}
```

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminListApprovals` (query) | `{ status?; mine?: boolean; cursor?; limit? }` | `Page<ApprovalRow>` | `admin.console` | none |
| `adminDecideApproval` | `{ id; approve: boolean; note: string }` | `{ status; result?: unknown }` | `admin.approve` plus the action's own permission | `admin.approval.approve` or `.reject`, then the action's own row |
| `adminCancelApproval` | `{ id; reason }` | `Changed` | the requester | `admin.approval.cancel` |

Rules:
- The requester can't decide their own request.
- Approving runs the stored action at once, as the approver. Its audit row has `data.approvalId` and `data.requestedBy`. If the target changed since the request, so that the preview no longer matches, the run is refused with `CONFLICT` and the request is marked `FAILED`.
- An expired request can't be approved.

### 8.2 Admin sign-in rules

These apply to every console query, action and CSV export. The rest of the app is unchanged, so an admin who also teaches keeps their normal session there.
- **Two-step sign-in is encouraged, not required.** Not every admin has it yet. So, as for owners, `viewer.user.twoFactorRequired` drives the existing "set it up, or remind me tomorrow" prompt, and the console never refuses a call for it (owner decision, 2026-12-05). `adminListStaff` shows who still lacks it.
- **Allowed IP ranges.** The environment variable `ADMIN_IP_ALLOWLIST` holds comma-separated CIDR ranges and is never committed. It is set in Vercel. When it is empty there is no limit. Otherwise a request from outside the ranges fails with `IP_NOT_ALLOWED` and writes an `admin.ip_refused` audit row. The address is the first `x-forwarded-for` hop, which Vercel sets.
- **Shorter sessions.** The console refuses a session older than `ADMIN_SESSION_HOURS` (default 12), and one idle for more than `ADMIN_IDLE_MINUTES` (default 30). Idle time is measured by a new `Session.adminSeenAt` column, which console calls update at most once a minute. A refused session is ended and the call fails with `REAUTH_REQUIRED`; B sends the admin to sign in again.
- Impersonation sessions (3.6) keep their own limits.

### 8.2a Batch 2 as built

Where this differs from 8.0 to 8.2 above, this wins.

**Each call's permission.** The level column in sections 3 to 5 is replaced by these. Every query needs `admin.console`.

| Permission | Calls |
| --- | --- |
| `admin.accounts` | `adminCreateAccount`, `adminCreateWorkspace`, `adminInviteStaff`, `adminBulkCreateAccounts`, `adminSuspendUser`, `adminUnsuspendUser`, `adminSuspendWorkspace`, `adminResumeWorkspace`, `adminScheduleDeletion`, `adminCancelDeletion`, `adminSetLegacyRole`, `adminSetMembership`, `adminSetTeamMembership`, `adminLinkGuardian`, `adminUnlinkGuardian`, `adminForcePasswordReset`, `adminRevokeSessions`, `adminSetEmailVerified`, `adminSwitchTeachingOn` |
| `admin.security` | `adminResetTwoFactor`, `adminChangeEmail` |
| `admin.impersonate` | `adminStartImpersonation` |
| `admin.money` | discount codes (create, update, deactivate, reactivate), every platform invoice action, credit notes, offsite payments, fee invoice void, adjust and mark paid, payout holds, `adminSetUsageCap`, `adminRetryProviderEvent`, `adminExtendTrial`, `adminSetComp`, `adminOverrideCourseTier`, `adminGrantAiCredits` |
| `admin.refund` | `adminRefundPayment`, `adminRefundFeeInvoice`, `adminWaiveRecovery`, `adminHoldRecovery`, `adminSettleRecoveryOffsite` |
| `admin.pricing` | `adminAddTierPrice` |
| `admin.ops` | `adminResendEmail`, `adminSuppressEmail`, `adminRetryWebhookDelivery`, `adminClearRateLimit` |
| `admin.delete` | `adminDeleteNow` |
| `admin.merge` | `adminTransferOwnership`, `adminMoveLearner` |
| `admin.staff` | `adminSetPlatformRole`, `adminSetStaffRole`, `adminSetAdminSettings` |
| `admin.approve` | `adminDecideApproval` (plus the action's own permission) |

`admin.delete` belongs to SUPER_ADMIN only; SUPPORT schedules deletions through `admin.accounts`. `admin.override` still means "may act on another Nexa admin". Old screens that check `can(viewer, "admin.override")` to show money tools should check `admin.money` instead.

**New calls.** Actions are in `src/features/admin/console/staff-actions.ts`; queries are in `staff-queries.ts`.

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminListStaff` (query) | `{}` | `Array<{ id; name; email; role; twoFactorEnabled; createdAt; confirmToken }>` | `admin.console` | none |
| `adminSetStaffRole` | `{ userId; role; reason; confirm /* their email */ }` | `Changed` | `admin.staff` | `admin.staff.role` |
| `adminSetPlatformRole` (changed) | adds `staffRole?`; a new Nexa admin starts as `SUPPORT` unless given | `Changed` | `admin.staff` | `admin.user.platform_role` |
| `adminGetAdminSettings` (query) | `{}` | `{ refundApprovalCents; updatedAt; ipAllowListOn: boolean; sessionHours; idleMinutes }` | `admin.console` | none |
| `adminSetAdminSettings` | `{ refundApprovalCents; reason }` | `Changed` | `admin.staff` | `admin.settings.update` |
| `adminListApprovals` (query) | `{ status?; mine?: boolean; cursor?; limit? }` | `Page<ApprovalRow>` | `admin.console` | none |
| `adminPendingApprovalCount` (query) | `{}` | `number` (others' pending requests) | `admin.console` | none |
| `adminDecideApproval` | `{ id; approve: boolean; note }` | `{ status: "EXECUTED" \| "REJECTED"; result?; auditId }` | `admin.approve` and the action's own | `admin.approval.approve` / `.reject`, then the action's own row with `approvalId` and `requestedBy` |
| `adminCancelApproval` | `{ id; reason }` | `Changed` | the requester | `admin.approval.cancel` |
| `adminSearch` (query) | `{ q; kinds? }` | `Array<{ kind; id; title; subtitle; href }>`; `href` follows B's routes | `admin.console` | none |

```ts
type ApprovalRow = {
  id: Id; action: string; status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED" | "EXPIRED" | "EXECUTED" | "FAILED";
  targetType: string; targetId: Id | null; workspaceId: Id | null; reason: string; preview: Preview;
  requestedBy: { id: Id; name: string }; decidedBy: { id: Id; name: string } | null; decidedAt: string | null; decisionNote: string | null;
  expiresAt: string; executedAt: string | null; error: string | null; createdAt: string; mine: boolean;
};
```

**Gated actions.** `adminDeleteNow`, `adminTransferOwnership`, and refunds above the threshold (`adminRefundPayment`, `adminRefundFeeInvoice`) return one of:
- `{ dryRun: true; preview }` when sent `dryRun: true`;
- `{ pending: true; approvalId; expiresAt; preview; auditId }` when a second admin is needed. Asking again for the same target returns the same request;
- the action's usual result once it runs.

**Previews.** `dryRun` exists on these four in batch 2. The other destructive actions gain it in later batches, one at a time, and each PR says which.

**`confirm` on the old actions** (`adminVoidPlatformInvoice`, `adminRefundPayment`, `adminRefundFeeInvoice`) stays optional, because today's billing dialogs don't send it. It becomes required once B's #297 screens are the only callers.

**The real merge** (`adminMergeAccounts`) moves to batch 6. The dry run (`adminPlanMerge`) stays.

**Errors from queries.** Queries throw `AdminError` for `IP_NOT_ALLOWED` and `REAUTH_REQUIRED`. B catches them in the admin layout:
- sign in again: link to `/auth`;
- network: show the message.

The CSV route answers 403, or 401 for `REAUTH_REQUIRED`, with `{ error, code }`.

### 8.3 Workspace caps

Caps are `UsageCap` rows, as today, on three meters:
- **seats**: `ACTIVE_STUDENTS`;
- **storage**: `STORAGE_MB`;
- **AI spend**: a new meter value `AI_SPEND_CENTS`, the ZAR cost of AI use (8.11) this billing period.

Enforced where the usage happens:

| Meter | Checked in | Over the cap, with `hardStop` |
| --- | --- | --- |
| `ACTIVE_STUDENTS` | enrolment, learner creation, imports | refused: "This workspace has reached its student limit" |
| `STORAGE_MB` | blob upload authorisation | refused: "This workspace is out of storage" |
| `AI_SPEND_CENTS` and `AI_MARKS` | AI assist runs, AI marking jobs, `hasService` for metered keys | refused, or the feature shows as off |

**An admin cap overrides.** When an `ADMIN`-source cap exists for a meter, it alone applies, so an admin can raise or lower a workspace's limit. `adminSetUsageCap` (section 4.6) gains `until?: string`; after that date the override lapses and the workspace's own caps apply again. Each override needs `admin.money` and a reason. Without `hardStop`, a cap only alerts (8.11).

### 8.4 Feature flags

Flags sit on top of the catalogue status. `hasService` respects them before anything else, including while `BILLING` is off. This rule goes into `contracts/services.md` in batch 4.

```prisma
model FeatureFlag {
  key         String   @id      // a service key, or another flag name
  killed      Boolean  @default(false) // the global kill switch
  rolloutBps  Int      @default(10000) // share of workspaces, 0–10000
  note        String?  @db.VarChar(500)
  updatedById String
  updatedAt   DateTime @updatedAt
}
model FeatureFlagWorkspace {
  key         String
  workspaceId String
  enabled     Boolean
  reason      String   @db.VarChar(500)
  updatedById String
  updatedAt   DateTime @updatedAt
  @@id([key, workspaceId])
}
```

`flagOn(key, workspaceId)` is pure and lives in `src/features/billing/flags.ts`:
1. Killed: off.
2. A workspace row exists: that row decides.
3. Otherwise on when `hash(key + ":" + workspaceId) mod 10000 < rolloutBps`. The hash is the first 4 bytes of SHA-256 as an unsigned integer, so it is stable across deploys.
4. No flag row at all: on.

The flags are read once per request, through `cache`.

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminListFlags` (query) | `{}` | `Array<{ key; killed; rolloutBps; note; workspaceOverrides: number; catalogueStatus: string \| null; updatedAt }>` | `admin.console` | none |
| `adminSetFlag` | `{ key; killed?; rolloutBps?; note?; reason }` | `Changed` | `admin.ops` | `admin.flag.set` |
| `adminSetWorkspaceFlag` | `{ key; workspaceId; enabled: boolean \| null /* null clears */; reason }` | `Changed` | `admin.ops` | `admin.flag.workspace` |
| `adminFlagWorkspaces` (query) | `{ key; cursor?; limit? }` | `Page<{ workspaceId; name; on: boolean; why: "killed" \| "override" \| "rollout" }>` | `admin.console` | none |

The kill switch takes no `confirm`, because it must be quick in an emergency.

### 8.5 Settlement reconciliation

The daily job `payments-settlements` runs at 01:00 UTC+2. It is added to `src/lib/jobs/registry.ts` and the scheduler. For the previous day it reads the provider's settlements and their transactions through a new `PaymentProvider.listSettlements(from, to)`, and compares them with our `Payment` and `Refund` rows. Each mismatch is stored once:

```prisma
model ReconciliationItem {
  id             String   @id @default(cuid())
  day            DateTime @db.Date
  kind           ReconciliationKind // MISSING_LOCAL MISSING_PROVIDER AMOUNT_MISMATCH STATUS_MISMATCH FEE_MISMATCH REFUND_MISMATCH
  reference      String
  paymentId      String?
  refundId       String?
  localCents     Int?
  providerCents  Int?
  detail         Json
  status         ReconciliationStatus @default(OPEN) // OPEN RESOLVED
  resolvedById   String?
  resolvedAt     DateTime?
  resolutionNote String?  @db.VarChar(1000)
  createdAt      DateTime @default(now())
  @@unique([day, kind, reference])
  @@index([status, day])
}
```

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminListReconciliationItems` (query, *CSV* `reconciliation-items`) | `{ status?; kind?; from?; to?; cursor?; limit? }` | `Page<ReconciliationItemRow>` | `admin.console` | none |
| `adminResolveReconciliationItem` | `{ id; note: string; reason }` | `Changed` | `admin.money` | `admin.reconciliation.resolve` |
| `adminReopenReconciliationItem` | `{ id; reason }` | `Changed` | `admin.money` | `admin.reconciliation.reopen` |
| `adminRunReconciliation` | `{ day: string; reason }` | `{ found: number; new: number }` | `admin.money` | `admin.reconciliation.run` |

A re-run never duplicates an item and never reopens a resolved one. The live view `adminReconcile` (4.7) stays.

### 8.6 Revenue metrics

MRR is the recurring amount a workspace is billed per 30-day period. It is taken from the seat and add-on lines of its latest renewal invoice, and excludes VAT, console-made invoices and one-off catch-up lines. It is read from a snapshot table, so a late payment never rewrites a past month:

```prisma
model RevenueSnapshot {
  month       String   // "YYYY-MM", Johannesburg time
  workspaceId String
  mrrCents    Int
  tierMix     Json     // { CORE: seats, PLUS: seats, PRO: seats }
  takenAt     DateTime @default(now())
  @@id([month, workspaceId])
}
```

The billing job writes the month's snapshot on the 1st, for the month just ended. The current month is computed live. A one-off backfill builds the past months from paid invoices; the owner's OK comes before running it on production.

`adminRevenueMetrics({ months?: number /* default 12, at most 36 */ })` (`admin.console`, *CSV* `revenue`) returns, per month:
- `mrrCents`, `workspaces`;
- `newCents`, `expansionCents`, `contractionCents`, `churnCents`, `reactivationCents`;
- `nrrBps`: net revenue retention, which is (MRR from workspaces that paid 12 months earlier) ÷ (their MRR then);
- `grossChurnBps`.

`adminAging({ kind: "platform" | "fees"; asOf? })` (`admin.console`, *CSV* `aging`) is a live query. It returns buckets of `0–30`, `31–60`, `61–90` and `90+` days past due, each with `{ cents; invoices; workspaces }`, plus the rows.

### 8.7 Closed billing periods

```prisma
model AccountingPeriod {
  month        String    @id // "YYYY-MM", Johannesburg time
  closedAt     DateTime
  closedById   String
  reopenedAt   DateTime?
  reopenedById String?
  reopenReason String?   @db.VarChar(500)
}
```

- Once a month is closed, a platform invoice issued in it can't be edited, re-issued or voided, and no offsite payment can be voided. The calls affected are `adminUpdatePlatformInvoice`, `adminReissuePlatformInvoice`, `adminVoidPlatformInvoice` and `adminVoidOffsitePayment`; each fails with `PERIOD_CLOSED`. Changes go through a credit note, which is dated today in an open month.
- Payments, refunds and credit notes against those invoices still work, and are booked in the month they happen.
- Parent fee invoices are the tutor's books, not Nexa's, so they are not affected.

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminListPeriods` (query) | `{ year? }` | `Array<{ month; closed: boolean; closedAt; closedBy; invoices: number; totalCents: number; creditNotesCents: number }>` | `admin.console` | none |
| `adminClosePeriod` | `{ month; reason; confirm /* the month */ }` | `Changed` | `admin.pricing` | `admin.period.close` |
| `adminReopenPeriod` | `{ month; reason; confirm /* the month */ }` | `Changed` | `admin.staff` (super admin) | `admin.period.reopen` |

A month can't be closed before it ends, nor while it has DRAFT invoices.

### 8.8 VAT and tax invoices

`BillingConfig` already holds `vatRegistered`, `vatNumber`, `vatRateBps` and `vatEffectiveFrom`. Batch 3 adds:
- `BillingConfig`: `legalName` and `address`, the supplier details on a tax invoice;
- `Subscription`: `billingLegalName`, `billingAddress` and `billingVatNumber`, the customer details;
- `PlatformInvoice`: `taxDetails Json?`, a snapshot of both parties' details taken when the invoice is issued, so later edits never rewrite an issued invoice.

When Nexa is VAT-registered, an invoice is titled "Tax invoice". It shows both parties' details and VAT numbers, the VAT rate and amount per line and in total, and the sequential number (4.2).

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminGetTaxSettings` (query) | `{}` | `{ vatRegistered; vatNumber; vatRateBps; vatEffectiveFrom; legalName; address }` | `admin.console` | none |
| `adminSetTaxSettings` | `{ vatRegistered?; vatNumber?; vatRateBps?; vatEffectiveFrom?; legalName?; address?; reason; confirm /* "VAT <rateBps>" */ }` | `{ before; after }` | `admin.pricing` | `admin.tax.settings` |
| `adminSetWorkspaceTaxDetails` | `{ workspaceId; legalName?; address?; vatNumber?; reason }` | `Changed` | `admin.money` | `admin.workspace.tax_details` |
| `adminInvoiceNumberGaps` (query) | `{ year }` | `{ first; last; count; gaps: string[] }` | `admin.console` | none |

A rate change applies to invoices issued on or after `vatEffectiveFrom`. Every invoice keeps the `vatRateBps` it was issued with. Workspace owners will also be able to edit their own tax details on B's billing page, through a new action in `contracts/billing.md`.

### 8.8a Batch 3 as built

Where this differs from 8.5 to 8.8 above, this wins. Actions are in `src/features/admin/console/books-actions.ts`, queries in `books-queries.ts`, and the pure rules in `books-core.ts`.

**Calls.**

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminListReconciliationItems` (query, *CSV* `reconciliation-items`) | `{ status?; kind?; from?; to? /* YYYY-MM-DD */; cursor?; limit? }` | `Page<ReconciliationItemRow>` | `admin.console` | none |
| `adminResolveReconciliationItem` | `{ id; note; reason }` | `Changed` | `admin.money` | `admin.reconciliation.resolve` |
| `adminReopenReconciliationItem` | `{ id; reason }` | `Changed` | `admin.money` | `admin.reconciliation.reopen` |
| `adminRunReconciliation` | `{ day: "YYYY-MM-DD"; reason }` (a day that has ended) | `{ found; new; auditId }` | `admin.money` | `admin.reconciliation.run` |
| `adminRevenueMetrics` (query, *CSV* `revenue?months=`) | `{ months?: 1..36 }` | `RevenueMonth[]`, oldest first | `admin.console` | none |
| `adminBackfillRevenue` | `{ from: "YYYY-MM"; to: "YYYY-MM"; reason }` | `{ months: string[]; rows; auditId }` | `admin.staff` | `admin.revenue.backfill` |
| `adminAging` (query, *CSV* `aging?kind=&asOf=`, rows only) | `{ kind?: "platform" \| "fees"; asOf? }` | `{ asOf; buckets: Array<{ bucket: "0-30" \| "31-60" \| "61-90" \| "90+"; cents; invoices; workspaces }>; rows; truncated }` | `admin.console` | none |
| `adminListPeriods` (query) | `{ year? }` | `PeriodRow[]`, January to this month | `admin.console` | none |
| `adminClosePeriod` | `{ month; reason; confirm /* the month */ }` | `Changed` | `admin.pricing` | `admin.period.close` |
| `adminReopenPeriod` | `{ month; reason; confirm /* the month */ }` | `Changed` | `admin.staff` | `admin.period.reopen` |
| `adminGetTaxSettings` (query) | `{}` | `{ vatRegistered; vatNumber; vatRateBps; vatEffectiveFrom; legalName; address }` | `admin.console` | none |
| `adminSetTaxSettings` | as 8.8 | `{ before; after; auditId }` | `admin.pricing` | `admin.tax.settings` |
| `adminSetWorkspaceTaxDetails` | `{ workspaceId; legalName?; address?; vatNumber?; reason }` | `Changed` | `admin.money` | `admin.workspace.tax_details` |
| `adminInvoiceNumberGaps` (query) | `{ year }` | `{ first; last; count; gaps: string[] }` | `admin.console` | none |

```ts
type ReconciliationItemRow = {
  id: Id; day: string; kind: "MISSING_LOCAL" | "MISSING_PROVIDER" | "AMOUNT_MISMATCH" | "STATUS_MISMATCH" | "FEE_MISMATCH" | "REFUND_MISMATCH";
  reference: string; paymentId: Id | null; refundId: Id | null; localCents: number | null; providerCents: number | null; detail: Json;
  status: "OPEN" | "RESOLVED"; resolvedById: Id | null; resolvedAt: string | null; resolutionNote: string | null; createdAt: string;
};
type RevenueMonth = {
  month: string; mrrCents: number; workspaces: number;
  newCents: number; expansionCents: number; contractionCents: number; churnCents: number; reactivationCents: number;
  nrrBps: number | null; grossChurnBps: number | null; tierMix: Record<string, number>;
  live: boolean; // computed now, not read from a snapshot
};
type PeriodRow = {
  month: string; closed: boolean; closedAt: string | null; closedBy: string | null; reopenedAt: string | null; reopenReason: string | null;
  invoices: number; totalCents: number; creditNotesCents: number; drafts: number;
};
```

**Settlement reconciliation.**
- There is no new job. The nightly `payments-reconcile` job checks the last two days (step 6), so a missed night catches up.
- It uses the provider's transaction list, which now carries the fee and the paid time, instead of a separate settlements call. A payment is judged on the day it was paid. The list is read a day either side, so payments near midnight are found.
- `REFUND_MISMATCH` is reserved: refunds are not compared yet.
- Only Nexa references (`nx-…`) are compared; other integrations on the same account are left alone.

**Revenue.**
- MRR is a workspace's latest paid renewal invoice whose period was running at the time. It counts the seat (`ADVANCE`), add-on, discount and waiver lines, and never goes below zero. `tierMix` counts seats per tier.
- The nightly reconcile job freezes last month on its first run after the month ends (step 7). It does this even while billing is off.
- A month with no snapshot is computed live from invoices (`live: true`). `adminBackfillRevenue` freezes such months; months already frozen are never changed.
- A workspace counts as a reactivation, rather than new, if it had MRR in any earlier month in the window read: the months asked for plus 13 before them.
- `nrrBps` and `grossChurnBps` are null when there is nothing to divide by.

**Closed periods.**
- These calls fail with `PERIOD_CLOSED` for an invoice issued in a closed month: `adminUpdatePlatformInvoice`, `adminReissuePlatformInvoice`, `adminVoidPlatformInvoice` and the platform side of `adminVoidOffsitePayment`.
- `adminIssuePlatformInvoice` is not affected: a month can't close while it holds drafts, and issuing dates the invoice today.
- Closing again after a reopen keeps one row, with a fresh `closedAt`.

**VAT and tax invoices.**
- `Subscription` keeps its existing `legalName` and `customerVatNumber`. Only `billingAddress` is new.
- Every new or re-issued platform invoice stores `taxDetails`: `{ vatRegistered; vatRateBps; supplier: { legalName; address; vatNumber }; customer: { name; legalName; address; vatNumber } }`. An issued draft stores them again when issued.
- The PDF uses the stored details. Invoices issued before batch 3 show today's details.
- A change in `adminSetTaxSettings` applies to invoices issued from then on. So `vatEffectiveFrom` can't be in the future; it defaults to today when the rate or registration changes.
- `confirm` is `"VAT <rateBps>"` of the rate after the change.
- Registering for VAT needs a VAT number, legal name and address. A VAT number is 10 digits starting with 4.
- `adminGetWorkspace` gains `taxDetails: { legalName; address; vatNumber } | null`, the workspace's current details, which are null before it has a billing account. Send `null` in `adminSetWorkspaceTaxDetails` to clear a field; leave a field out to keep it.
- The owners' own edit of their tax details is not in this batch. It will come through `contracts/billing.md`.

### 8.9 Announcements and maintenance banners

```prisma
model Announcement {
  id          String   @id @default(cuid())
  kind        AnnouncementKind // INFO WARNING MAINTENANCE
  title       String   @db.VarChar(120)
  body        String   @db.VarChar(1000) // plain text
  linkUrl     String?  @db.VarChar(300)
  startsAt    DateTime
  endsAt      DateTime
  dismissible Boolean  @default(true) // always false for MAINTENANCE
  personas    String[] @default([]) // learner guardian staff admin; empty: everyone
  workspaceIds String[] @default([])
  branchIds   String[] @default([])
  tierKeys    TierKey[] @default([])
  createdById String
  archivedAt  DateTime?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
}
model AnnouncementDismissal {
  announcementId String
  userId         String
  dismissedAt    DateTime @default(now())
  @@id([announcementId, userId])
}
```

The targets combine with AND: persona, then workspace, then branch, then plan. Within one target, any match counts. An empty target matches everyone.

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `getActiveAnnouncements(viewer)` (query, for B's shell) | — | `Array<{ id; kind; title; body; linkUrl; dismissible; endsAt }>` | any signed-in viewer | none |
| `dismissAnnouncement` | `{ id }` | `Changed` | any signed-in viewer | none (not an admin action) |
| `adminListAnnouncements` (query) | `{ status?: "scheduled" \| "live" \| "ended" \| "archived"; cursor?; limit? }` | `Page<AnnouncementRow & { dismissals: number; reach: number }>` | `admin.console` | none |
| `adminCreateAnnouncement`, `adminUpdateAnnouncement` | the model's fields, `reason`, `requestId?` | `{ id }` | `admin.ops` | `admin.announcement.create` / `.update` |
| `adminArchiveAnnouncement` | `{ id; reason }` | `Changed` | `admin.ops` | `admin.announcement.archive` |
| `adminPreviewAnnouncementReach` (query) | the targets | `{ users: number; workspaces: number }` | `admin.console` | none |

Copy follows `docs/revamp/copy.md`, so no supplier names. B renders the banner; MAINTENANCE uses the warning tone and has no close button.

### 8.10 Abuse and rate limits

```prisma
model AuthEvent {
  id             String        @id @default(cuid())
  kind           AuthEventKind // SIGN_IN_FAILED SIGN_IN_OK SIGN_UP LOCKED UNLOCKED BLOCKED_IP
  userId         String?
  identifierHash String?       // keyed hash of the email or username typed, lower-cased
  ip             String?       @db.VarChar(64)
  userAgent      String?       @db.VarChar(300)
  createdAt      DateTime      @default(now())
  @@index([kind, createdAt])
  @@index([ip, createdAt])
  @@index([identifierHash, createdAt])
}
model BlockedIp {
  id          String    @id @default(cuid())
  cidr        String    @db.VarChar(64)
  reason      String    @db.VarChar(500)
  expiresAt   DateTime?
  createdById String
  createdAt   DateTime  @default(now())
  removedAt   DateTime?
}
```

Better Auth hooks write the events. A blocked IP is refused on sign-in and sign-up paths with "Too many attempts. Try again later." Automatic lockout: 10 failed sign-ins for one identifier within 15 minutes sets a new `User.lockedUntil` 30 minutes ahead and writes a `LOCKED` event. Raw IPs are kept for 30 days under 8.13.

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminAuthEvents` (query, *CSV* `auth-events`) | `{ kind?; userId?; ip?; from?; to?; cursor?; limit? }` | `Page<AuthEventRow>` | `admin.console` | none |
| `adminSignupVelocity` (query) | `{ hours?: number /* default 48 */ }` | `{ perHour: Array<{ hour; signUps; failedSignIns }>; topIps: Array<{ ip; signUps; failedSignIns; blocked: boolean }> }` | `admin.console` | none |
| `adminBlockIp` | `{ cidr; until?: string; reason }` | `{ id }` | `admin.ops` | `admin.ip.block` |
| `adminUnblockIp` | `{ id; reason }` | `Changed` | `admin.ops` | `admin.ip.unblock` |
| `adminLockUser` / `adminUnlockUser` | `{ userId; until?; reason }` / `{ userId; reason }` | `Changed` | `admin.security` | `admin.user.lock` / `.unlock` |
| `adminFlaggedStudyChats` (query) | `{ workspaceId?; from?; to?; cursor?; limit? }` | `Page<{ chatId; workspace; course; student: { id; name }; flaggedAt; excerpt: string /* the flagged message, 300 chars */; riskAlertId: Id \| null }>` | `admin.console` | none |
| `adminViewStudyChat` (query) | `{ chatId; reason }` | the whole chat | `admin.security` | `admin.study_chat.view` (a read that is audited) |

The feed covers every workspace, newest first. Opening a whole chat is audited because the chats are minors' private messages.

### 8.10a Batch 5 as built

Where this differs from 8.9 and 8.10 above, this wins. The models are in `core.prisma`. Admin actions are in `src/features/admin/console/safety-actions.ts`, admin queries in `safety-queries.ts`. The viewer side of announcements is in `src/features/notifications/announcements/actions.ts`; the sign-in rules are in `src/features/auth/abuse-core.ts`.

**Calls.**

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `getActiveAnnouncements()` (query) | none: it reads the viewer | `ActiveAnnouncement[]`, MAINTENANCE first, at most 20 | any signed-in viewer | none |
| `dismissAnnouncement` | `{ id }` | `{ changed }` | any signed-in viewer | none |
| `adminListAnnouncements` (query) | `{ status?; cursor?; limit? }` | `Page<AnnouncementRow>` | `admin.console` | none |
| `adminPreviewAnnouncementReach` (query) | `{ personas?; workspaceIds?; branchIds?; tierKeys? }` | `{ users; workspaces }` | `admin.console` | none |
| `adminCreateAnnouncement` | the fields below, `reason`, `requestId?` | `{ id; auditId }` | `admin.ops` | `admin.announcement.create` |
| `adminUpdateAnnouncement` | `{ id }`, the fields below, `reason` | `{ id; auditId }` | `admin.ops` | `admin.announcement.update` |
| `adminArchiveAnnouncement` | `{ id; reason }` | `Changed` | `admin.ops` | `admin.announcement.archive` |
| `adminAuthEvents` (query, *CSV* `auth-events`) | `{ kind?; userId?; ip?; from?; to?; cursor?; limit? }` | `Page<AuthEventRow>` | `admin.console` | none |
| `adminSignupVelocity` (query) | `{ hours?: 1..168 }` (default 48) | `{ perHour; topIps }`, at most 20 IPs | `admin.console` | none |
| `adminListBlockedIps` (query) | `{ all?: boolean }` | `BlockedIpRow[]`, live first | `admin.console` | none |
| `adminBlockIp` | `{ cidr; until?; reason; requestId? }` | `{ id; auditId }` | `admin.ops` | `admin.ip.block` |
| `adminUnblockIp` | `{ id; reason }` | `Changed` | `admin.ops` | `admin.ip.unblock` |
| `adminLockUser` | `{ userId; until?; reason }` (default 24 hours) | `Changed` | `admin.security` | `admin.user.lock` |
| `adminUnlockUser` | `{ userId; reason }` | `Changed` | `admin.security` | `admin.user.unlock` |
| `adminFlaggedStudyChats` (query) | `{ workspaceId?; from?; to?; cursor?; limit? }` | `Page<FlaggedStudyChatRow>` | `admin.console` | none |
| `adminViewStudyChat` (query) | `{ chatId; reason }` | `{ auditId; chat }` | `admin.security` | `admin.study_chat.view` |

```ts
type ActiveAnnouncement = { id: string; kind: "INFO" | "WARNING" | "MAINTENANCE"; title: string; body: string; linkUrl: string | null; dismissible: boolean; endsAt: string };
// Announcement fields for create and update (update replaces them all):
//   kind; title (≤120); body (plain text, ≤1000); linkUrl? (https, or a path starting with "/");
//   startsAt; endsAt (after startsAt, at most a year later); dismissible? (default true; always false for MAINTENANCE);
//   personas?: ("learner" | "guardian" | "staff" | "admin")[]; workspaceIds?; branchIds?; tierKeys?: ("CORE" | "PLUS" | "PRO")[]
type AnnouncementRow = ActiveAnnouncement-like fields & {
  startsAt: string; status: "scheduled" | "live" | "ended" | "archived";
  personas: string[]; workspaceIds: string[]; branchIds: string[]; tierKeys: string[];
  createdBy: { id; name } | null; createdAt: string; updatedAt: string; archivedAt: string | null;
  dismissals: number; reach: number; // people, approximate
};
type AuthEventRow = { id; at; kind: "SIGN_IN_FAILED" | "SIGN_IN_OK" | "SIGN_UP" | "LOCKED" | "UNLOCKED" | "BLOCKED_IP"; user: { id; name; email } | null; ip: string | null; userAgent: string | null };
type BlockedIpRow = { id; cidr; reason; expiresAt: string | null; createdBy: { id; name } | null; createdAt; removedAt: string | null; active: boolean };
type FlaggedStudyChatRow = { id; chatId; workspace: { id; name }; course: { id; name }; student: { id; name }; flaggedAt; concern: string | null; excerpt: string; riskAlertId: string | null };
// adminViewStudyChat().chat: { id; title; flaggedAt; createdAt; workspace; course; student; messages: Array<{ id; role: "USER" | "ASSISTANT"; content; concern; outOfScope; at }> }
```

**Announcements.**
- Targets combine with AND. Within one target any match counts. An empty target matches everyone.
- A learner or guardian matches a branch or plan through the courses they (or their children) are enrolled in. Staff match through their workspace.
- Reach is approximate: branch targets count the whole workspace, and `admin` counts only when no workspace, branch or plan target is set.
- An archived announcement can't be edited. Archiving takes it down at once.

**Sign-in abuse.**
- Every sign-in, sign-up and callback path refuses a blocked IP with "Too many attempts. Try again later." and logs a `BLOCKED_IP` event. Blocks apply within a minute on every server; at once on the one that made the change.
- `/0` ranges are refused. `until` must be in the future.
- Email and username sign-in refuse a locked account with the same message. The automatic lock is 10 failures for one identifier in 15 minutes, for 30 minutes. A lock also stops a new session from any other method.
- An admin lock signs the account out everywhere. Locking yourself is refused, and locking another Nexa admin needs `admin.override`.
- Events keep a keyed hash of what was typed, never the email or username itself. The housekeeping job clears IPs and user agents after 30 days.
- Impersonation sessions write no `SIGN_IN_OK` event.

### 8.11 AI usage and cost

This reads the metering that already exists: `AiAssistRun` (feature, model, tokens, `costMicroUsd`, credits) and `UsageRecord` for AI marking (`providerCostMilliCents`). Costs are shown in USD as metered, and in ZAR using `BillingConfig.usdZarRate`, a new column with an admin-set rate.

| Call | Input | Returns | Permission |
| --- | --- | --- | --- |
| `adminAiUsage` (query, *CSV* `ai-usage`) | `{ from; to; groupBy: "workspace" \| "feature" \| "model" \| "day"; workspaceId? }` | `Array<{ key; label; runs; inputTokens; outputTokens; costMicroUsd; costCents; credits }>` | `admin.console` |
| `adminAiTopSpenders` (query) | `{ days?: number /* default 30 */ }` | `Array<{ workspaceId; name; costCents; capCents: number \| null; percentOfCap: number \| null }>` | `admin.console` |
| `adminSetAiAlertSettings` | `{ usdZarRate?; dailyPlatformAlertUsd?; reason }` | `{ before; after }` | `admin.pricing` |

**Cap alerts.** Each hour the billing job compares each workspace's AI spend this period with its `AI_SPEND_CENTS` cap. At 80% and again at 100% it emails the workspace's owners once per level per period, using `UsageCap.notifiedLevel`, and adds an item to `adminPlatformKpis().attention`. It also alerts the Nexa admins when the platform's AI cost for the day passes `dailyPlatformAlertUsd`. Off production, mail reaches only the owner's inbox.

### 8.11a Batch 4 as built

Where this differs from 8.3, 8.4 and 8.11 above, this wins. Actions are in `src/features/admin/console/usage-actions.ts`, queries in `usage-queries.ts`. The rules are in `src/features/billing/cap-rules.ts` and `flags.ts`.

**Calls.**

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminSetUsageCap` (changed) | adds `until?: string \| null` and the meter `AI_SPEND_CENTS` (rand cents per period) | `Changed` | `admin.money` | `admin.usage_cap.set` |
| `adminListFlags` (query) | `{}` | `FlagListRow[]` | `admin.console` | none |
| `adminSetFlag` | `{ key; killed?; rolloutBps?; note?; reason }` | `Changed` | `admin.ops` | `admin.flag.set` |
| `adminSetWorkspaceFlag` | `{ key; workspaceId; enabled: boolean \| null; reason }` | `Changed` | `admin.ops` | `admin.flag.workspace` |
| `adminFlagWorkspaces` (query) | `{ key; cursor?; limit? }` | `Page<{ workspaceId; name; on; why: "killed" \| "override" \| "rollout"; overrideReason }>` | `admin.console` | none |
| `adminAiUsage` (query, *CSV* `ai-usage`) | `{ from?; to?; groupBy?: "workspace" \| "feature" \| "model" \| "day"; workspaceId? }` | `AiUsageRow[]` | `admin.console` | none |
| `adminAiTopSpenders` (query) | `{ days?: 1..366 }` | `Array<{ workspaceId; name; costCents; costMicroUsd; capCents; percentOfCap }>`, at most 50 | `admin.console` | none |
| `adminGetAiAlertSettings` (query) | `{}` | `{ usdZarRate; dailyPlatformAlertUsd; lastAlertOn }` | `admin.console` | none |
| `adminSetAiAlertSettings` | `{ usdZarRate?; dailyPlatformAlertUsd?: number \| null; reason }` | `{ before; after; auditId }` | `admin.pricing` | `admin.ai.alert_settings` |

```ts
type FlagListRow = {
  key: string; killed: boolean; rolloutBps: number; note: string | null; workspaceOverrides: number;
  catalogueStatus: string | null; updatedAt: string | null;
  exists: boolean; // false: a catalogue key with no flag yet, on everywhere
};
type AiUsageRow = { key: string; label: string; runs: number; inputTokens: number; outputTokens: number; costMicroUsd: number; costCents: number; credits: number };
```

`adminGetWorkspace().usageCaps[]` gains `until` and `applies`. `adminGetPlatformInvoiceDetail({ id })` (query, `admin.console`, in `money-queries.ts`) returns one invoice, drafts included. It has the list row plus `periodClosed`, `discountCodeId` and `lines`. Its offsite payments, credit notes and card payments each carry their ids; credit notes are the ones applied to it plus the workspace's open ones, marked `appliedHere`. Platform invoice list rows gain `consoleMade`. `usedThisPeriod` is rand cents for `AI_SPEND_CENTS`. `adminPlatformKpis()` gains `aiCostTodayMicroUsd` and `aiCapsReached`.

**Caps.**
- A Nexa admin's cap that hasn't lapsed is the only one that applies. It is enforced even while `BILLING` is off. The workspace's own caps (trial, owner) still apply only while billing is on.
- Setting or changing an admin cap resets its alert level.
- Where caps are checked:
  - students: enrolment, learner creation, imports, join requests (`assertCanAddLearners`);
  - AI marks: AI marking jobs and `hasService("ai-marking")`;
  - AI spend: AI help, AI marking and `hasService` for `ai-assist`, `ai-marking` and `study-assistant`;
  - storage: the upload token route, for course, test, assignment and workspace uploads.
- **Storage isn't metered yet.** Nothing records storage use, so a storage cap only refuses uploads at a limit of 0. Use 0 to stop a workspace uploading.
- The owners' billing page doesn't list `AI_SPEND_CENTS` caps; its meters are those of `billing.md`.
- Cap emails at 80% and 100% go out as before, only while billing is on, and only for the caps that apply.

**AI cost.**
- AI help is metered in micro-USD. AI marking is metered in rand milli-cents, converted when it ran. The console shows rand at `usdZarRate`, and USD for marking converted back at that rate.
- Credit pricing still uses the `AI_USD_TO_ZAR` setting. `usdZarRate` changes only what the console and the AI spend cap count.
- The platform alert runs in the hourly billing job, with `BILLING` off too. Once a day, when today's cost (Johannesburg) passes `dailyPlatformAlertUsd`, it raises a Sentry error. It sends no email.

**Flags.**
- `adminSetWorkspaceFlag` creates the flag, on for every workspace, if it doesn't exist. So every override has a flag row, and a key with no row costs `hasService` no lookup.
- Flag keys are lower-case letters, digits, dots and dashes.
- `services.md` rules 10 and 11 record this for B.

### 8.12 Data requests

```prisma
model DataRequest {
  id           String            @id @default(cuid())
  kind         DataRequestKind   // EXPORT DELETION
  userId       String
  via          DataRequestVia    // SELF SUPPORT EMAIL
  status       DataRequestStatus @default(RECEIVED) // RECEIVED VERIFYING IN_PROGRESS DONE REFUSED
  receivedAt   DateTime          @default(now())
  dueAt        DateTime          // receivedAt + 30 days
  assignedToId String?
  verifiedAt   DateTime?
  verifiedById String?
  completedAt  DateTime?
  completion   Json?             // what was done: export counts and expiry, or the deletion date and what was kept for law
  refusedReason String?          @db.VarChar(1000)
  supportQueryId String?
  @@index([status, dueAt])
}
```

- A self-service export (`users/export.ts`) or deletion request (`users/deletion.ts`) creates its row itself, with status `IN_PROGRESS`, because signing in verified the person.
- When a self-service export finishes, or a scheduled deletion is anonymised, the row moves to `DONE` with its completion record.
- A request by email or support starts at `RECEIVED`, and an admin verifies the person before it goes further.

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminListDataRequests` (query, *CSV* `data-requests`) | `{ status?; kind?; overdue?: boolean; assignedToId?; cursor?; limit? }` | `Page<DataRequestRow & { daysLeft: number }>` | `admin.console` | none |
| `adminCreateDataRequest` | `{ kind; userId; via: "SUPPORT" \| "EMAIL"; supportQueryId?; reason; requestId? }` | `{ id; dueAt }` | `admin.delete` | `admin.data_request.create` |
| `adminVerifyDataRequest` | `{ id; how: string /* how identity was checked */; reason }` | `Changed` | `admin.delete` | `admin.data_request.verify` |
| `adminAssignDataRequest` | `{ id; toUserId: Id \| null; reason }` | `Changed` | `admin.delete` | `admin.data_request.assign` |
| `adminRunDataRequest` | `{ id; reason; confirm /* the user's confirm token */ }` | `{ status; completion }` | `admin.delete` (deletion: two-person approval as `adminDeleteNow`) | `admin.data_request.run` |
| `adminRefuseDataRequest` | `{ id; refusedReason; reason }` | `Changed` | `admin.delete` | `admin.data_request.refuse` |

Running an export calls `exportUserData` and emails the person a link. Running a deletion schedules it through `requestAccountDeletionFor`, or, with approval, runs `anonymiseAccount` at once. A legal hold (8.13) stops a deletion with `LEGAL_HOLD`. Requests nearer than 7 days to `dueAt` go into the KPI `attention` list.

### 8.13 Data retention and legal holds

```prisma
model RetentionRule {
  dataType    String   @id // see the table
  keepDays    Int
  enabled     Boolean  @default(false)
  updatedById String?
  updatedAt   DateTime @updatedAt
}
model LegalHold {
  id           String    @id @default(cuid())
  userId       String?
  workspaceId  String?
  reason       String    @db.VarChar(1000)
  createdById  String
  createdAt    DateTime  @default(now())
  releasedAt   DateTime?
  releasedById String?
  releaseReason String?  @db.VarChar(500)
}
```

| `dataType` | Default keep | Minimum | Rows |
| --- | --- | --- | --- |
| `auth_events` | 90 days (raw IP cleared after 30) | 30 | `AuthEvent` |
| `rate_limits` | 1 day | 1 | `RateLimit` |
| `sessions_expired` | 30 days | 1 | expired `Session` |
| `outbound_email` | 180 days | 30 | sent or suppressed `OutboundEmail` |
| `job_runs` | 90 days | 14 | `JobRun` |
| `webhook_deliveries` | 30 days (today's prune) | 7 | `WebhookDelivery` |
| `payment_events` | 5 years | 5 years | `PaymentEvent` |
| `activity_log` | 2 years | 90 days | `ActivityLog` |
| `study_chats_left` | 1 year after the learner leaves | 90 days | `StudyChat` of archived learners |
| `audit_log` | never | 5 years | `AuditLog` |

- Invoices, payments, refunds and credit notes are financial records. They are never deleted by a rule, because tax law asks for 5 years.
- The `housekeeping` job runs every enabled rule in batches and records the counts in its `JobRun` result.
- Rows tied to a user or workspace under an active legal hold are skipped.
- **Rules ship disabled.** Turning a rule on deletes production rows, so each needs the owner's OK under AGENTS.md 4.2. The PR lists the rules, and the owner switches them on with `adminSetRetentionRule`.

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminListRetentionRules` (query) | `{}` | `Array<{ dataType; keepDays; minimumDays; enabled; dueNow: number /* rows a run would delete */ }>` | `admin.console` | none |
| `adminSetRetentionRule` | `{ dataType; keepDays?; enabled?; reason; confirm /* the dataType */ }` | `{ before; after }` | `admin.delete` and `admin.staff` | `admin.retention.set` |
| `adminListLegalHolds` (query) | `{ active?: boolean; userId?; workspaceId?; cursor?; limit? }` | `Page<LegalHoldRow>` | `admin.console` | none |
| `adminPlaceLegalHold` | `{ userId? ; workspaceId?; reason }` (one of the two) | `{ id }` | `admin.staff` | `admin.legal_hold.place` |
| `adminReleaseLegalHold` | `{ id; reason; confirm /* the user's or workspace's confirm token */ }` | `Changed` | `admin.staff` | `admin.legal_hold.release` |

A legal hold blocks:
- account deletion, both scheduled (the due date passes but nothing is anonymised until release) and immediate;
- workspace cleanup after cancellation;
- data request deletions;
- retention deletes for that user's or workspace's rows.

The account 360 and workspace 360 show the hold.

### 8.14 Support

Support queries (`contracts/support.md`) gain:
- `assignedToId`;
- `firstStaffReplyAt`, stamped by the first non-internal staff reply;
- `resolvedAt`, stamped when the status becomes `CLOSED` and cleared if it reopens.

Internal notes already exist (`SupportMessage.internal`). The console adds them for Nexa staff on every query, including ones routed to a workspace.

```prisma
model SupportCannedReply {
  id          String    @id @default(cuid())
  title       String    @db.VarChar(120)
  body        String    @db.VarChar(5000)
  topic       SupportTopic?
  createdById String
  updatedAt   DateTime  @updatedAt
  archivedAt  DateTime?
}
```

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminSupportQueue` (query, *CSV* `support`) | `{ status?; topic?; route?; assignedToId?: Id \| "none"; overdue?: boolean; cursor?; limit? }` | `Page<SupportRow & { firstReplyMinutes: number \| null; resolveMinutes: number \| null; breached: boolean }>` | `admin.console` | none |
| `adminSupportMetrics` (query) | `{ from; to; groupBy?: "topic" \| "route" \| "assignee" }` | `Array<{ key; queries; medianFirstReplyMinutes; p90FirstReplyMinutes; medianResolveMinutes; breaches }>` | `admin.console` | none |
| `adminAssignSupportQuery` | `{ id; toUserId: Id \| null; reason }` | `Changed` | `admin.accounts` | `admin.support.assign` |
| `adminAddSupportNote` | `{ id; body }` | `{ messageId }` | `admin.console` | `admin.support.note` (the reason is the note) |
| `adminListCannedReplies` (query) | `{ topic?; q? }` | `Array<CannedReplyRow>` | `admin.console` | none |
| `adminSaveCannedReply` | `{ id?; title; body; topic?; reason }` | `{ id }` | `admin.accounts` | `admin.support.canned_save` |
| `adminArchiveCannedReply` | `{ id; reason }` | `Changed` | `admin.accounts` | `admin.support.canned_archive` |

- A breach is no first reply within 1 business day (Monday to Friday, 08:00 to 17:00 Johannesburg time), or no resolution within 5.
- The timers on queries from before the migration start empty.

### 8.14a Batch 6 as built

Where this differs from 8.12 to 8.14 above, this wins. Actions are in `src/features/admin/console/privacy-actions.ts`, queries in `privacy-queries.ts`, the rules in `privacy-core.ts`. The retention runner is `retention.ts`; holds and data request records are in `src/features/users/privacy.ts`. The schema went into `core.prisma` (data requests, retention, holds) and `messaging.prisma` (support), because `check-schema-split` allows only the agreed files.

**Calls.**

| Call | Input | Returns | Permission | Audit |
| --- | --- | --- | --- | --- |
| `adminListDataRequests` (query, *CSV* `data-requests`) | `{ status?; kind?; overdue?; assignedToId?; userId?; cursor?; limit? }` | `Page<DataRequestRow>` | `admin.console` | none |
| `adminCreateDataRequest` | `{ kind; userId; via: "SUPPORT" \| "EMAIL"; supportQueryId?; reason; requestId? }` | `{ id; dueAt; auditId }` | `admin.delete` | `admin.data_request.create` |
| `adminVerifyDataRequest` | `{ id; how; reason }` | `Changed` | `admin.delete` | `admin.data_request.verify` |
| `adminAssignDataRequest` | `{ id; toUserId: Id \| null; reason }` | `Changed` | `admin.delete` | `admin.data_request.assign` |
| `adminRunDataRequest` | `{ id; reason; confirm }` | `{ status; completion; downloadUrl: string \| null; auditId }` | `admin.delete` | `admin.data_request.run` |
| `GET /api/admin/data-requests/<id>/export` | none | the JSON export, as a download | `admin.delete` | `admin.data_request.export` |
| `adminRefuseDataRequest` | `{ id; refusedReason; reason }` | `Changed` | `admin.delete` | `admin.data_request.refuse` |
| `adminListRetentionRules` (query) | `{}` | `RetentionRuleRow[]` | `admin.console` | none |
| `adminSetRetentionRule` | `{ dataType; keepDays?; enabled?; reason; confirm /* the dataType */ }` | `{ before; after; auditId }` | `admin.delete` and `admin.staff` | `admin.retention.set` |
| `adminListLegalHolds` (query) | `{ active?; userId?; workspaceId?; cursor?; limit? }` | `Page<LegalHoldRow>` | `admin.console` | none |
| `adminPlaceLegalHold` | `{ userId? ; workspaceId?; reason }` (exactly one) | `{ id; auditId }` | `admin.staff` | `admin.legal_hold.place` |
| `adminReleaseLegalHold` | `{ id; reason; confirm }` | `Changed` | `admin.staff` | `admin.legal_hold.release` |
| `adminSupportQueue` (query, *CSV* `support`) | `{ status?; topic?; route?; assignedToId?: Id \| "none"; overdue?; cursor?; limit? }` | `Page<SupportRow>` | `admin.console` | none |
| `adminSupportMetrics` (query) | `{ from?; to?; groupBy?: "topic" \| "route" \| "assignee" }` (default the last 30 days, by topic) | `SupportMetricRow[]` | `admin.console` | none |
| `adminAssignSupportQuery` | `{ id; toUserId: Id \| null; reason }` | `Changed` | `admin.accounts` | `admin.support.assign` |
| `adminAddSupportNote` | `{ id; body }` | `{ messageId; auditId }` | `admin.console` | `admin.support.note` |
| `adminListCannedReplies` (query) | `{ topic?; q? }` | `CannedReplyRow[]` | `admin.console` | none |
| `adminSaveCannedReply` | `{ id?; title; body; topic?; reason }` | `{ id; auditId }` | `admin.accounts` | `admin.support.canned_save` |
| `adminArchiveCannedReply` | `{ id; reason }` | `Changed` | `admin.accounts` | `admin.support.canned_archive` |
| `adminMergeAccounts` | `{ keepUserId; mergeUserId; reason; confirm; dryRun? }` | `GatedOutcome`, then `{ keepUserId; moved; auditId }` | `admin.merge`, two-person | `admin.user.merge` |

```ts
type Person = { id: string; name: string; email: string } | null;
type DataRequestRow = {
  id; kind: "EXPORT" | "DELETION"; via: "SELF" | "SUPPORT" | "EMAIL"; status: "RECEIVED" | "VERIFYING" | "IN_PROGRESS" | "DONE" | "REFUSED";
  user: Person; assignedTo: Person; receivedAt; dueAt; daysLeft: number; // negative once overdue
  verifiedAt: string | null; verifiedBy: Person; verifiedHow: string | null; completedAt: string | null; completion: unknown;
  refusedReason: string | null; supportQueryId: string | null; onLegalHold: boolean;
};
type RetentionRuleRow = { dataType; label; keepDays; minimumDays; defaultDays; note: string | null; enabled: boolean; updatedAt: string | null; dueNow: number };
type LegalHoldRow = { id; user: Person; workspace: { id; name; slug } | null; reason; createdBy: Person; createdAt; active: boolean; releasedAt: string | null; releasedBy: Person; releaseReason: string | null };
type SupportRow = {
  id; number; subject; kind; topic; route: "NEXA" | "WORKSPACE"; status: "OPEN" | "ANSWERED" | "CLOSED";
  workspace: { id; name } | null; requester: { userId: string | null; name; email; persona }; assignedTo: Person;
  createdAt; lastActivityAt; firstStaffReplyAt: string | null; closedAt: string | null;
  firstReplyMinutes: number | null; resolveMinutes: number | null; breached: boolean; // business minutes
};
type SupportMetricRow = { key; label; queries; medianFirstReplyMinutes: number | null; p90FirstReplyMinutes: number | null; medianResolveMinutes: number | null; breaches: number };
type CannedReplyRow = { id; title; body; topic: SupportTopic | null; createdBy: Person; updatedAt };
```

`adminGetAccount` and `adminGetWorkspace` gain `legalHolds: Array<{ id; reason; createdAt }>`, the active ones. `adminGetAccount().user` gains `lockedUntil: string | null` (null when not locked or the lock has lapsed) and `mergedIntoUserId: string | null`. `adminPlatformKpis` gains `dataRequestsDueSoon` (open, due within 7 days) and `dataRequestsOverdue`.

**Data requests.**
- Verifying sets `IN_PROGRESS`. `VERIFYING` is in the enum but unused.
- Running an export doesn't email the person. It returns `downloadUrl`. The admin downloads the file there, which marks the request `DONE` with its counts, and sends it to the person through support.
- Running a deletion schedules the usual 14-day deletion, which emails the person a cancel link. To delete at once, use `adminDeleteNow`, which needs a second admin. The request is `DONE` once the account is anonymised; a cancelled deletion closes it as `REFUSED`.
- Self-service writes its own rows. A self-service export is one `DONE` row. Asking to delete an account makes an `IN_PROGRESS` row, or moves the open one on.
- `confirm` on run is the person's confirm token.

**Retention and holds.**
- Rules ship disabled. Turning one on deletes rows at the next daily housekeeping run, up to 20,000 per rule per run. The housekeeping `JobRun` result has the counts under `retention`.
- `payment_events` and `audit_log` default to 5 and 10 years and can't go below 5. Invoices, payments, refunds and credit notes have no rule.
- The housekeeping job still removes job runs and webhook deliveries after 30 days, as before. A rule for them only ever removes more.
- `study_chats_left` deletes chats untouched for the keep period whose student is no longer an active learner in that workspace.
- A hold on an account stops its scheduled and immediate deletion (`LEGAL_HOLD`), its data request deletions, its merge, and retention deletes of its rows. A hold on a workspace stops retention deletes of the workspace's rows. There is no workspace cleanup after cancellation yet for it to stop.
- Releasing a hold takes the account's confirm token or the workspace's slug.

**Support.**
- `resolvedAt` is the existing `closedAt`: set when a query closes, cleared when it reopens.
- `firstStaffReplyAt` is stamped by the first staff reply that isn't an internal note. For older queries the timers use their first such message, so they aren't empty after all.
- `overdue` filters the page it reads, so an overdue page can be short.
- Metrics read at most 5,000 queries.

### 8.15 The real account merge

`adminMergeAccounts` moves everything that belongs to `mergeUserId` onto `keepUserId`, then closes the merged account. It is gated like `adminDeleteNow`: without `approvalId` it returns `{ pending, approvalId }`, and a second admin with `admin.merge` approves it. `confirm` is the merged account's confirm token.

- **Refused** when `adminPlanMerge` lists a conflict. Two new conflicts join the old ones: `LEGAL_HOLD` (either account) and `GUARDIAN_OF_EACH_OTHER`. Merging your own account, either side, is refused.
- **Moves:**
  - memberships, learner records, guardianships, and the student and tutor profiles, with every mark, submission and class that hangs off them;
  - fee invoices (as student and as payer), payments, redemptions, saved card customers;
  - study chats, assistant blocks, at-risk alerts, support queries and messages, saved questions, join requests, bookings made, referral codes and referrals;
  - notifications, activity, emails, AI usage, credit entries, auth events and data requests.
- **Where both accounts have the same thing**, the kept account's row wins and the other is dropped or left behind: a guardianship to the same person, a saved card customer for the same workspace, a referral code in the same workspace. If both have a student profile, the one with work moves to the kept account.
- **Stays as it was:** "who did it" columns (audit rows, created-by, decided-by), which record history.
- **The merged account** loses its sign-in, two-factor, sessions, preferences and tokens. It is renamed "Merged account", given a placeholder email, and marked deleted, with `User.mergedIntoUserId` set.
- **The preview** compares only memberships, learners, guardianships and profiles, so a new notification doesn't void an approval. Other counts are in its warnings.
- There is no unmerge.

## 9. Changes

- **Draft 1 (2026-12-05).** First version. The migration `48_admin_console` adds:
  - `User`: `suspendedAt`, `suspendedUntil`, `suspendReason`, `suspendedById`;
  - `Workspace`: `suspendedAt`, `suspendReason`, `suspendedById`;
  - `PayoutAccount`: `holdAt`, `holdUntil`, `holdReason`;
  - `DiscountCode`: `workspaceIds`, `maxPerWorkspace`;
  - `PlatformInvoice`: `consoleMade`.
- **Draft 1.1 (2026-12-05).** What A and B agreed by message:
  - added `adminSearchWorkspaces`, `adminGetWorkspace`, `adminPlatformKpis` and `adminAuditActions`;
  - every action returns `auditId`;
  - `AuditRow` gains `workspaceName` and `reason`; memberships in the account 360 gain `workspace.confirmToken` and `soleOwner`;
  - `adminCreateAccount` returns `userId: null` when it sends an invite; `adminInviteStaff` takes ADMIN or TUTOR; `adminBulkCreateAccounts` takes students or staff; `adminMoveLearner` returns the new learner id; `adminCreateWorkspace` returns `signInCode` for a new owner;
  - section 5 matches the code (`adminServiceDrift`, `adminEmailHealth`, suppress by address, rate limits by row id);
  - console-made invoices share the `NX-` sequence and are marked `consoleMade` (there is no `NXC-` series).
- **Draft 2 (2026-12-05).** Section 8: the owner's 14 additions and the batches they ship in.
- **Draft 2.1 (2026-12-05).** Batch 2 as built (8.2a). Migration `49_admin_staff` adds:
  - `User.nexaStaffRole`;
  - `Session.adminSeenAt`;
  - `AdminApproval`;
  - `AdminSettings`.
- **Draft 2.2 (2026-12-05).** Batch 3 as built (8.8a). Migration `50_admin_books` adds:
  - `BillingConfig.legalName` and `address`;
  - `Subscription.billingAddress`;
  - `PlatformInvoice.taxDetails`;
  - `AccountingPeriod`, `ReconciliationItem` and `RevenueSnapshot`.
- **Draft 2.3 (2026-12-05).** Batch 4 as built (8.11a). Migration `51_admin_usage` adds:
  - the meter `AI_SPEND_CENTS` and `UsageCap.until`;
  - `BillingConfig.usdZarRate`;
  - `AdminSettings.dailyPlatformAlertUsd` and `aiAlertSentOn`;
  - `FeatureFlag` and `FeatureFlagWorkspace`.
- **Draft 2.4 (2026-12-05).** Batch 5 as built (8.10a). Migration `52_admin_safety` adds:
  - `User.lockedUntil`;
  - `AuthEvent` and `BlockedIp`;
  - `Announcement` and `AnnouncementDismissal`.
- **Draft 2.5 (2026-12-05).** Batch 6 as built (8.14a) and the real merge (8.15). Migration `53_admin_privacy` adds:
  - `DataRequest`, `RetentionRule` and `LegalHold`;
  - `SupportQuery.assignedToId` and `firstStaffReplyAt`, and `SupportCannedReply`;
  - `User.mergedIntoUserId`.
- Batch 5's models moved from `safety.prisma` into `core.prisma` (no SQL change), because `check-schema-split` allows only the agreed files.
