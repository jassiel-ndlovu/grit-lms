/**
 * Turns what A's admin actions return (contracts/admin.md section 1:
 * next-safe-action `{ data?, serverError?, validationErrors? }`, with
 * `serverError` as "CODE: message") into what ActionDialog shows. The code
 * is for us; the admin reads the message. Pure (scripts/check-admin-ui.ts).
 */

export type SafeActionResult<T> = { data?: T; serverError?: string; validationErrors?: unknown } | undefined;

const CODE_HINT: Record<string, string> = {
  NOT_FOUND: "It no longer exists. Reload the page to see the latest.",
  FORBIDDEN: "Your admin role can't do this. Destructive actions need the override permission.",
  CONFIRM_MISMATCH: "The confirmation text doesn't match. Type it exactly as shown.",
  CONFLICT: "Something else changed first.",
  INVALID: "Check the fields and try again.",
  DISABLED: "This is switched off on this deployment.",
  PERIOD_CLOSED: "That month's books are closed. Issue a credit note instead.",
};

/** "CONFLICT: A sole owner…" → { code: "CONFLICT", message: "A sole owner…" }. */
export function splitServerError(e: string): { code: string | null; message: string } {
  const m = /^([A-Z_]{3,40}):\s*([\s\S]*)$/.exec(e.trim());
  if (!m) return { code: null, message: e.trim() };
  return { code: m[1], message: m[2].trim() || CODE_HINT[m[1]] || "That didn't work." };
}

function firstValidationMessage(v: unknown): string | null {
  if (!v || typeof v !== "object") return null;
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (k === "_errors" && Array.isArray(val) && typeof val[0] === "string") return val[0];
    const inner = firstValidationMessage(val);
    if (inner) return inner;
  }
  return null;
}

export function actionOutcome<T>(
  r: SafeActionResult<T>,
  ok: string | ((data: T) => string),
): { ok: string; auditId: string | null; data: T } | { error: string } {
  if (!r) return { error: "We couldn't reach the server. Nothing was changed. Try again." };
  if (r.serverError) {
    const { code, message } = splitServerError(r.serverError);
    // A stale page is the usual cause of these two; say how to recover.
    const hint = (code === "CONFLICT" || code === "NOT_FOUND") && !message.includes(CODE_HINT[code]) ? ` ${CODE_HINT[code]}` : "";
    return { error: `${message}${hint}`.trim() };
  }
  if (r.validationErrors) return { error: firstValidationMessage(r.validationErrors) ?? CODE_HINT.INVALID };
  if (r.data === undefined) return { error: "The server didn't answer. Reload to see whether it worked." };
  const data = r.data;
  const auditId = data && typeof data === "object" && "auditId" in data && typeof (data as { auditId: unknown }).auditId === "string" ? (data as { auditId: string }).auditId : null;
  const changed = data && typeof data === "object" && "changed" in data ? (data as { changed: unknown }).changed : undefined;
  // A gated action (admin.md 8.2a) may wait for a second admin instead of running.
  const pending = pendingApproval(data);
  if (pending) return { ok: pendingText(pending.expiresAt), auditId, data };
  const text = typeof ok === "function" ? ok(data) : ok;
  return { ok: changed === false ? `Nothing to change: it was already this way.` : text, auditId, data };
}

/** A gated action's "needs a second admin" answer, or null. */
export function pendingApproval(data: unknown): { approvalId: string; expiresAt: string | null } | null {
  if (!data || typeof data !== "object" || (data as { pending?: unknown }).pending !== true) return null;
  const d = data as { approvalId?: unknown; expiresAt?: unknown };
  return typeof d.approvalId === "string" ? { approvalId: d.approvalId, expiresAt: typeof d.expiresAt === "string" ? d.expiresAt : null } : null;
}

const PENDING_PREFIX = "Sent for a second admin's approval.";
/** True for the message pendingText makes, so a dialog doesn't move on as if it ran. */
export const isPendingText = (ok: string) => ok.startsWith(PENDING_PREFIX);

/** "Sent for approval…" with the expiry day, in words. */
export function pendingText(expiresAt: string | null): string {
  const when = expiresAt ? new Date(expiresAt).toLocaleDateString("en-ZA", { day: "numeric", month: "short", timeZone: "Africa/Johannesburg" }) : null;
  return `${PENDING_PREFIX} Nothing has changed yet; it runs when another admin approves it on Approvals${when ? `, by ${when}` : ""}.`;
}
