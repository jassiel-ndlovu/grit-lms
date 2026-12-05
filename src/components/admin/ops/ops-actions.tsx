"use client";

/**
 * Operations action dialogs (contracts/admin.md 5): resend or suppress an
 * email, retry a webhook delivery, clear a rate limit. All undoable or
 * harmless, so none needs typed confirmation; each still asks for a reason.
 */

import * as React from "react";
import { MailX, RotateCw, Send, Unlock } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { adminClearRateLimit, adminResendEmail, adminRetryWebhookDelivery, adminSuppressEmail } from "@/features/admin/console/ops-actions";

import { ActionDialog } from "../action-dialog";
import { actionOutcome } from "../action-result";

const small = (icon: React.ReactNode, text: string) => (
  <Button type="button" size="sm" variant="outline">
    {icon} {text}
  </Button>
);

export function ResendEmail({ email }: { email: { id: string; to: string; template: string } }) {
  return (
    <ActionDialog
      trigger={small(<Send aria-hidden className="size-4" />, "Resend")}
      title={`Resend ${email.template}`}
      description={`Sends a fresh copy to ${email.to} now. Sign-in emails can't be resent; the person asks for a new one.`}
      submitLabel="Resend email"
      loadPreview={async () => ({ changes: [{ label: email.to, before: null, after: `${email.template}, sent again now` }], undoable: false, undoHint: "An email can't be unsent.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminResendEmail({ id: email.id, reason }), (d) => `Resend: ${String(d.outcome).toLowerCase()}.`)}
    />
  );
}

export function SuppressEmail({ email }: { email: { id: string; to: string; template: string } }) {
  return (
    <ActionDialog
      trigger={small(<MailX aria-hidden className="size-4" />, "Stop")}
      title={`Stop sending ${email.template}`}
      description={`It won't be sent or retried. For mail to ${email.to} that shouldn't go out.`}
      submitLabel="Stop this email"
      loadPreview={async () => ({ changes: [{ label: email.to, before: "queued or failed", after: "suppressed" }], undoable: true, undoHint: "Resend it from this list if it was stopped by mistake.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminSuppressEmail({ id: email.id, reason }), (d) => (d.suppressed ? "Email stopped." : "Nothing to stop: it was already sent or stopped."))}
    />
  );
}

/** Stop everything still queued for one address. */
export function SuppressAddress() {
  const [to, setTo] = React.useState("");
  const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim());
  return (
    <ActionDialog
      trigger={small(<MailX aria-hidden className="size-4" />, "Stop mail to an address")}
      title="Stop queued mail to an address"
      description="Every email still queued for this address is stopped. Mail queued after this still goes."
      submitLabel="Stop queued mail"
      previewKey={to}
      fields={
        <div className="flex flex-col gap-1">
          <Label htmlFor="sup-to">Email address</Label>
          <Input id="sup-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      }
      loadPreview={async () => (ok ? { changes: [{ label: to.trim().toLowerCase(), before: "queued mail", after: "suppressed" }], undoable: true, undoHint: "Resend any of them from the list.", warnings: [] } : { error: "Enter an email address." })}
      run={async (reason) => actionOutcome(await adminSuppressEmail({ to: to.trim(), reason }), (d) => `${d.suppressed} queued ${d.suppressed === 1 ? "email" : "emails"} stopped.`)}
    />
  );
}

export function RetryWebhook({ delivery }: { delivery: { id: string; event: string; url: string } }) {
  return (
    <ActionDialog
      trigger={small(<RotateCw aria-hidden className="size-4" />, "Retry")}
      title={`Retry ${delivery.event}`}
      description={`Queues it to ${delivery.url} again; it goes out within a minute.`}
      submitLabel="Retry delivery"
      loadPreview={async () => ({ changes: [{ label: "Delivery", before: "failed", after: "pending" }], undoable: false, undoHint: "The workspace's server may act on it again; webhook receivers should ignore repeats.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminRetryWebhookDelivery({ id: delivery.id, reason }), "Delivery queued again.")}
    />
  );
}

export function ClearRateLimit({ limit }: { limit: { id: string; key: string; count: number } }) {
  return (
    <ActionDialog
      trigger={small(<Unlock aria-hidden className="size-4" />, "Clear")}
      title="Clear this rate limit"
      description="For someone locked out by too many tries who has been checked. The count starts again from zero."
      submitLabel="Clear limit"
      loadPreview={async () => ({ changes: [{ label: limit.key, before: `${limit.count} requests`, after: "0" }], undoable: false, undoHint: "It builds up again with new requests.", warnings: [] })}
      run={async (reason) => actionOutcome(await adminClearRateLimit({ id: limit.id, reason }), "Rate limit cleared.")}
    />
  );
}
