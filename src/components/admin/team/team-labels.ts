/**
 * Labels and helpers for the admin team screens: the two-person approvals
 * inbox and staff roles (contracts/admin.md 8.1, 8.2a). Pure
 * (scripts/check-admin-ui.ts).
 */

import type { StatusTone } from "@/components/shell/status-chip";

import type { ActionChange, ActionPreview } from "../dialog-rules";
import type { FilterSpec } from "../url-state";

type Label = { label: string; tone: StatusTone };

export const APPROVAL_STATUS: Record<string, Label> = {
  PENDING: { label: "Waiting", tone: "warning" },
  APPROVED: { label: "Approved", tone: "info" },
  EXECUTED: { label: "Done", tone: "success" },
  REJECTED: { label: "Rejected", tone: "neutral" },
  CANCELLED: { label: "Withdrawn", tone: "neutral" },
  EXPIRED: { label: "Expired", tone: "neutral" },
  FAILED: { label: "Failed", tone: "danger" },
};

/** A's gated action names (gated.ts GATED) in words. */
export const APPROVAL_ACTION: Record<string, string> = {
  adminDeleteNow: "Delete an account now",
  adminTransferOwnership: "Move workspace ownership",
  adminRefundPayment: "Refund a payment",
  adminRefundFeeInvoice: "Refund a fee invoice",
};

export const approvalActionLabel = (a: string) => APPROVAL_ACTION[a] ?? a;

export const APPROVAL_FILTERS = {
  status: { kind: "enum", values: ["ALL", ...Object.keys(APPROVAL_STATUS)] },
  mine: { kind: "enum", values: ["yes", "no"] },
  cursor: { kind: "text", max: 200 },
} satisfies Record<string, FilterSpec>;

/** A stored preview value as a short line of text. */
export function previewValue(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

/** A's stored Preview (unknown values) as the dialog's ActionPreview. */
export function toActionPreview(p: { changes?: Array<{ label: string; before: unknown; after: unknown }>; undoable?: boolean; undoHint?: string; confirmText?: string; warnings?: string[] } | null | undefined): ActionPreview {
  const changes: ActionChange[] = (p?.changes ?? []).map((c) => ({ label: c.label, before: previewValue(c.before), after: previewValue(c.after) }));
  return { changes, undoable: !!p?.undoable, undoHint: p?.undoHint, confirmText: p?.confirmText, warnings: p?.warnings ?? [] };
}

