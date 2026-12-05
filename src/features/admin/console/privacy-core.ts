/**
 * Privacy and support, pure rules (docs/revamp/contracts/admin.md 8.12 to
 * 8.14). scripts/check-admin-console.ts tests them.
 */

const DAY_MS = 86_400_000;

/* ------------------------------------------------------------------------- */
/* 8.12 Data requests                                                        */
/* ------------------------------------------------------------------------- */

/** POPIA gives 30 days to answer. */
export const DATA_REQUEST_DAYS = 30;
/** Requests this close to their due date go into the KPI attention list. */
export const DATA_REQUEST_WARN_DAYS = 7;

export type DataRequestStatus = "RECEIVED" | "VERIFYING" | "IN_PROGRESS" | "DONE" | "REFUSED";

export function dataRequestDueAt(receivedAt: Date): Date {
  return new Date(receivedAt.getTime() + DATA_REQUEST_DAYS * DAY_MS);
}

/** Whole days left until due; negative once overdue. */
export function daysLeft(dueAt: Date, now: Date = new Date()): number {
  return Math.ceil((dueAt.getTime() - now.getTime()) / DAY_MS);
}

export function isOpenRequest(status: DataRequestStatus): boolean {
  return status !== "DONE" && status !== "REFUSED";
}

/** Why a request can't be run now, or null. A request by email or support must be verified first. */
export function runProblem(r: { status: DataRequestStatus; verifiedAt: Date | null; via: string }): string | null {
  if (!isOpenRequest(r.status)) return `It is ${r.status.toLowerCase()}`;
  if (r.via !== "SELF" && !r.verifiedAt) return "Verify the person first";
  return null;
}

/* ------------------------------------------------------------------------- */
/* 8.13 Retention                                                            */
/* ------------------------------------------------------------------------- */

export type RetentionType = {
  dataType: string; label: string; defaultDays: number; minimumDays: number;
  /** Shown instead of the default when it isn't a plain number of days. */
  note?: string;
};

export const RETENTION_TYPES: readonly RetentionType[] = [
  { dataType: "auth_events", label: "Sign-in events", defaultDays: 90, minimumDays: 30, note: "Raw IPs are cleared after 30 days whatever this says." },
  { dataType: "rate_limits", label: "Rate-limit counters", defaultDays: 1, minimumDays: 1 },
  { dataType: "sessions_expired", label: "Expired sessions", defaultDays: 30, minimumDays: 1 },
  { dataType: "outbound_email", label: "Sent and suppressed emails", defaultDays: 180, minimumDays: 30 },
  { dataType: "job_runs", label: "Job runs", defaultDays: 90, minimumDays: 14, note: "The housekeeping job already removes runs after 30 days." },
  { dataType: "webhook_deliveries", label: "Webhook deliveries", defaultDays: 30, minimumDays: 7, note: "Already pruned after 30 days." },
  { dataType: "payment_events", label: "Payment provider events", defaultDays: 1826, minimumDays: 1826 },
  { dataType: "activity_log", label: "Activity log", defaultDays: 730, minimumDays: 90 },
  { dataType: "study_chats_left", label: "Study chats of learners who left", defaultDays: 365, minimumDays: 90 },
  { dataType: "audit_log", label: "Admin and staff audit log", defaultDays: 3653, minimumDays: 1826, note: "Kept for ever unless switched on." },
];

export function retentionType(dataType: string): RetentionType | null {
  return RETENTION_TYPES.find((t) => t.dataType === dataType) ?? null;
}

/** Why a keep period can't be saved, or null. */
export function retentionProblem(dataType: string, keepDays: number): string | null {
  const t = retentionType(dataType);
  if (!t) return "Unknown data type";
  if (!Number.isInteger(keepDays)) return "Give a whole number of days";
  if (keepDays < t.minimumDays) return `Keep it at least ${t.minimumDays} days`;
  if (keepDays > 36_500) return "At most 100 years";
  return null;
}

/* ------------------------------------------------------------------------- */
/* 8.13 Legal holds                                                          */
/* ------------------------------------------------------------------------- */

export function holdTargetProblem(t: { userId?: string | null; workspaceId?: string | null }): string | null {
  if (!!t.userId === !!t.workspaceId) return "Give an account or a workspace, not both";
  return null;
}

/* ------------------------------------------------------------------------- */
/* 8.14 Support timers                                                       */
/* ------------------------------------------------------------------------- */

/** Johannesburg is UTC+2 all year. */
const SAST_MS = 2 * 3_600_000;
const OPEN_HOUR = 8;
const CLOSE_HOUR = 17;
export const BUSINESS_DAY_MINUTES = (CLOSE_HOUR - OPEN_HOUR) * 60;
export const FIRST_REPLY_DAYS = 1;
export const RESOLVE_DAYS = 5;

/** Minutes of business time (Monday to Friday, 08:00 to 17:00 Johannesburg) between two instants. */
export function businessMinutesBetween(from: Date, to: Date): number {
  if (to <= from) return 0;
  let total = 0;
  // Walk local days; at most a few hundred for any real query.
  const local = (d: Date) => new Date(d.getTime() + SAST_MS);
  const start = local(from), end = local(to);
  const day = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  for (let i = 0; day.getTime() <= end.getTime() && i < 4000; i++, day.setUTCDate(day.getUTCDate() + 1)) {
    const dow = day.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const open = day.getTime() + OPEN_HOUR * 3_600_000;
    const close = day.getTime() + CLOSE_HOUR * 3_600_000;
    const a = Math.max(open, start.getTime()), b = Math.min(close, end.getTime());
    if (b > a) total += (b - a) / 60_000;
  }
  return Math.floor(total);
}

export type SupportTimers = { firstReplyMinutes: number | null; resolveMinutes: number | null; breached: boolean };

/**
 * Business minutes to the first staff reply and to closing. A breach is no
 * first reply within 1 business day, or no resolution within 5, counted to
 * now while still waiting. Queries from before the timers start empty and
 * never breach on first reply.
 */
export function supportTimers(q: { createdAt: Date; firstStaffReplyAt: Date | null; closedAt: Date | null; status: string; timersFrom: Date | null }, now: Date = new Date()): SupportTimers {
  const tracked = !q.timersFrom || q.createdAt >= q.timersFrom;
  const firstReplyMinutes = q.firstStaffReplyAt ? businessMinutesBetween(q.createdAt, q.firstStaffReplyAt) : null;
  const closed = q.status === "CLOSED" && q.closedAt;
  const resolveMinutes = closed ? businessMinutesBetween(q.createdAt, q.closedAt!) : null;
  const waitingReply = firstReplyMinutes ?? (tracked ? businessMinutesBetween(q.createdAt, now) : 0);
  const waitingResolve = resolveMinutes ?? businessMinutesBetween(q.createdAt, now);
  const breached = waitingReply > FIRST_REPLY_DAYS * BUSINESS_DAY_MINUTES || waitingResolve > RESOLVE_DAYS * BUSINESS_DAY_MINUTES;
  return { firstReplyMinutes, resolveMinutes, breached };
}

/** The p-th percentile (0 to 100) by nearest rank; null for no values. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * s.length));
  return s[Math.min(rank, s.length) - 1];
}
