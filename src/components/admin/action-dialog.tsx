"use client";

/**
 * ActionDialog: the one dialog every admin write goes through.
 *
 *   Title · what this does
 *   [fields the action needs]
 *   What changes      label   before → after        (from A's preview)
 *   Warnings
 *   Reason            [required, kept in the audit log]
 *   Type "…" to confirm  (destructive actions only)
 *   You can undo this: … / This can't be undone.
 *   [Cancel] [Verb]
 *
 * The preview is loaded when the dialog opens and again whenever
 * `previewKey` changes (the fields changed). Rules in dialog-rules.ts.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowRight, Loader2, RotateCcw, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { canSubmit, changeSide, reasonProblem, undoLine, REASON_MAX, type ActionPreview } from "./dialog-rules";

export type PreviewResult = ActionPreview | { error: string };
export type RunResult = { ok: string; auditId?: string | null } | { error: string };

export interface ActionDialogProps {
  title: string;
  description: React.ReactNode;
  /** The button text: a verb, e.g. "Suspend account". */
  submitLabel: string;
  destructive?: boolean;
  /** Uncontrolled: the element that opens it. */
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Inputs the action needs; the caller keeps their state. */
  fields?: React.ReactNode;
  /** Change this when the fields change, to reload the preview. */
  previewKey?: string;
  loadPreview: () => Promise<PreviewResult>;
  run: (reason: string, confirmTyped: string) => Promise<RunResult>;
  /** Called after success, before the page refreshes (e.g. navigate away). */
  onDone?: (result: { ok: string; auditId?: string | null }) => void;
}

export function ActionDialog(props: ActionDialogProps) {
  const [innerOpen, setInnerOpen] = React.useState(false);
  const open = props.open ?? innerOpen;
  const setOpen = props.onOpenChange ?? setInnerOpen;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {props.trigger ? <DialogTrigger asChild>{props.trigger}</DialogTrigger> : null}
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        {open ? <ActionBody {...props} close={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ActionBody({
  title, description, submitLabel, destructive, fields, previewKey, loadPreview, run, onDone, close,
}: ActionDialogProps & { close: () => void }) {
  const router = useRouter();
  const id = React.useId();
  const [preview, setPreview] = React.useState<ActionPreview | null>(null);
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [reason, setReason] = React.useState("");
  const [typed, setTyped] = React.useState("");
  const [touched, setTouched] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Keep the latest loader without re-running on every render.
  const loader = React.useRef(loadPreview);
  loader.current = loadPreview;

  React.useEffect(() => {
    let live = true;
    setLoading(true);
    setPreviewError(null);
    loader.current().then(
      (r) => {
        if (!live) return;
        setLoading(false);
        if ("error" in r) {
          setPreview(null);
          setPreviewError(r.error);
        } else {
          setPreview(r);
        }
      },
      () => {
        if (!live) return;
        setLoading(false);
        setPreview(null);
        setPreviewError("We couldn't work out what this would change. Check your connection and try again.");
      },
    );
    return () => {
      live = false;
    };
  }, [previewKey]);

  const ready = canSubmit({ preview, reason, typed, busy });
  const reasonError = touched ? reasonProblem(reason) : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!ready) return;
    setBusy(true);
    setError(null);
    let r: RunResult;
    try {
      r = await run(reason.trim(), typed.trim());
    } catch {
      r = { error: "We couldn't reach the server. Nothing was changed. Try again." };
    }
    setBusy(false);
    if ("error" in r) return setError(r.error);
    toast.success(r.ok, r.auditId ? { description: `Audit ${r.auditId}` } : undefined);
    onDone?.(r);
    close();
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          {destructive ? <ShieldAlert aria-hidden className="text-destructive size-5" /> : null}
          {title}
        </DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>

      {fields ? <div className="space-y-3">{fields}</div> : null}

      <section aria-labelledby={`${id}-changes`} className="space-y-2">
        <h3 id={`${id}-changes`} className="text-sm font-medium">
          What changes
        </h3>
        {loading ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 aria-hidden className="size-4 animate-spin" /> Working out what changes…
          </p>
        ) : previewError ? (
          <p role="alert" className="text-destructive text-sm">
            {previewError}
          </p>
        ) : preview && preview.changes.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing changes: it&apos;s already this way.</p>
        ) : preview ? (
          <ul className="border-border divide-border divide-y rounded-md border text-sm">
            {preview.changes.map((c, i) => (
              <li key={`${c.label}-${i}`} className="grid gap-1 px-3 py-2 sm:grid-cols-[10rem_1fr]">
                <span className="text-muted-foreground">{c.label}</span>
                <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-xs">
                  <span className="text-muted-foreground line-through decoration-1">{changeSide(c.before)}</span>
                  <ArrowRight aria-label="becomes" className="size-3 shrink-0" />
                  <span className="text-foreground break-all">{changeSide(c.after)}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {preview?.warnings.length ? (
          <ul className="space-y-1">
            {preview.warnings.map((w) => (
              <li key={w} className="text-foreground bg-warning/10 flex gap-2 rounded-md px-3 py-2 text-sm">
                <AlertTriangle aria-hidden className="text-warning mt-0.5 size-4 shrink-0" />
                {w}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-reason`}>Reason</Label>
        <Textarea
          id={`${id}-reason`}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          onBlur={() => setTouched(true)}
          maxLength={REASON_MAX}
          rows={2}
          required
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={`${id}-reason-help`}
          placeholder="Why, and who asked (ticket or email)."
        />
        <p id={`${id}-reason-help`} className={cn("text-xs", reasonError ? "text-destructive" : "text-muted-foreground")}>
          {reasonError ?? "Kept in the audit log with your name."}
        </p>
      </div>

      {preview?.confirmText ? (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-confirm`}>
            Type <span className="bg-muted rounded px-1 font-mono">{preview.confirmText}</span> to confirm
          </Label>
          <Input
            id={`${id}-confirm`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
          />
        </div>
      ) : null}

      {preview ? (
        <p className={cn("flex items-start gap-2 text-sm", preview.undoable ? "text-muted-foreground" : "text-destructive font-medium")}>
          {preview.undoable ? <RotateCcw aria-hidden className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />}
          {undoLine(preview)}
        </p>
      ) : null}

      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={close} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" variant={destructive ? "destructive" : "default"} disabled={!ready}>
          {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}
