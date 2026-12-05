/**
 * The rules every admin action dialog follows (owner, 5 Dec 2026): show what
 * will change, ask for a reason, ask for typed confirmation when the action
 * is destructive, and say plainly whether it can be undone. Pure, so the
 * rules are checked without a browser (scripts/check-admin-ui.ts).
 *
 * `ActionPreview` is the shape B asked A for (b-admin-console-ia.md). The
 * dialog adapts whatever A's preview returns into it.
 */

export interface ActionChange {
  label: string;
  before: string | null;
  after: string | null;
}

export interface ActionPreview {
  changes: ActionChange[];
  /** Whether the admin can reverse it afterwards. */
  undoable: boolean;
  /** How to reverse it, or why it can't be. */
  undoHint?: string;
  /** Set for destructive actions: the exact text the admin types. */
  confirmText?: string;
  warnings: string[];
}

export const REASON_MIN = 3;
export const REASON_MAX = 500;

/** Why the reason can't be sent yet, or null when it's fine. */
export function reasonProblem(reason: string): string | null {
  const r = reason.trim();
  if (r.length === 0) return "Say why. The reason is kept in the audit log with your name.";
  if (r.length < REASON_MIN) return `Write at least ${REASON_MIN} characters, so the next admin knows why.`;
  if (r.length > REASON_MAX) return `Keep it under ${REASON_MAX} characters.`;
  return null;
}

/** Typed confirmation matches: exact, ignoring the spaces around it. */
export function confirmMatches(confirmText: string | undefined, typed: string): boolean {
  if (!confirmText) return true;
  return typed.trim() === confirmText.trim();
}

export function canSubmit(input: { preview: ActionPreview | null; reason: string; typed: string; busy: boolean }): boolean {
  if (input.busy || !input.preview) return false;
  if (reasonProblem(input.reason)) return false;
  return confirmMatches(input.preview.confirmText, input.typed);
}

/** The line every dialog shows above its buttons. */
export function undoLine(p: Pick<ActionPreview, "undoable" | "undoHint">): string {
  if (p.undoable) return p.undoHint ? `You can undo this: ${lowerFirst(p.undoHint)}` : "You can undo this later.";
  return p.undoHint ? `This can't be undone. ${p.undoHint}` : "This can't be undone.";
}

function lowerFirst(s: string) {
  return s.length > 0 ? s[0].toLowerCase() + s.slice(1) : s;
}

/** "—" for a missing side, so "before → after" always reads. */
export function changeSide(v: string | null): string {
  return v === null || v === "" ? "—" : v;
}
