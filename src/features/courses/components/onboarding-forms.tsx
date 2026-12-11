"use client";

/**
 * The setup steps' forms (a/ux/01, sections 3 and 4). Each calls one server
 * action and moves on; nothing is kept in the browser, so leaving and
 * coming back is safe.
 */

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, Loader2, User } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createWorkspace, updateWorkspaceProfile } from "@/features/workspaces/actions";
import { MAX_SUBJECTS, MAX_SUBJECT_LENGTH, checkSlug, normalizeSubjects } from "@/features/workspaces/onboarding-rules";
import { cn } from "@/lib/utils";

import { nextStep, previousStep, stepHref, timeZoneOptions, workspaceNameProblem, type OnboardingStep } from "../lib/onboarding-ui";
import { payoutErrorMessage } from "../lib/payouts-ui";

const SELECT =
  "border-input bg-background h-9 w-full rounded-md border px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

function ErrorText({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="text-destructive text-sm">
      {error}
    </p>
  ) : null;
}

/** Back, Skip and Continue, in the layout the design draws. */
export function StepButtons({
  step,
  busy,
  continueLabel = "Continue",
  skippable,
}: {
  step: OnboardingStep;
  busy: boolean;
  continueLabel?: string;
  skippable: boolean;
}) {
  const back = previousStep(step);
  const next = nextStep(step);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
      {back ? (
        <Button asChild variant="ghost">
          <Link href={stepHref(back)}>Back</Link>
        </Button>
      ) : (
        <span />
      )}
      <span className="flex flex-wrap gap-2">
        {skippable ? (
          <Button asChild variant="outline">
            <Link href={next ? stepHref(next) : "/dashboard"}>Skip for now</Link>
          </Button>
        ) : null}
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
          {continueLabel}
        </Button>
      </span>
    </div>
  );
}

/* ───── Solo or Organisation ───── */

const KINDS = [
  {
    kind: "SOLO" as const,
    icon: User,
    title: "Solo practice",
    lead: "I teach my own students.",
    body: "You own the organisation and teach in it.",
  },
  {
    kind: "ORGANISATION" as const,
    icon: Building2,
    title: "Organisation",
    lead: "We run a centre with several tutors.",
    body: "You manage tutors and teams. You don't have to teach.",
  },
];

/** `billing`: payments are open, so the trial starts at once; otherwise it starts when they open. */
export function KindChooser({ billing }: { billing: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState<"SOLO" | "ORGANISATION" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function choose(kind: "SOLO" | "ORGANISATION") {
    setBusy(kind);
    setError(null);
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const res = await createWorkspace({ kind, ...(timezone ? { timezone } : {}) });
    if (!res?.data) {
      setBusy(null);
      return setError(res?.validationErrors ? "Something about that didn't work. Try again." : payoutErrorMessage(res?.serverError));
    }
    router.push(stepHref("business"));
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {KINDS.map((k) => (
          <button
            key={k.kind}
            type="button"
            onClick={() => void choose(k.kind)}
            disabled={busy != null}
            aria-busy={busy === k.kind}
            className={cn(
              "border-border hover:border-primary focus-visible:ring-ring flex flex-col items-start gap-3 rounded-xl border p-5 text-left transition-colors outline-none focus-visible:ring-2 disabled:opacity-60",
              busy === k.kind && "border-primary",
            )}
          >
            <span className="bg-muted text-foreground grid size-10 place-items-center rounded-lg">
              {busy === k.kind ? <Loader2 aria-hidden className="size-5 animate-spin" /> : <k.icon aria-hidden className="size-5" />}
            </span>
            <span className="space-y-1">
              <span className="text-foreground block font-semibold">{k.title}</span>
              <span className="text-foreground block text-sm">{k.lead}</span>
              <span className="text-muted-foreground block text-sm">{k.body}</span>
            </span>
          </button>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">
        You can&apos;t change this later, but you can set up another organisation.{" "}
        {billing ? "Your 14-day trial starts now, with no card." : "Nexa is free until payments open. Your 14-day trial starts then, with no card."}
      </p>
      <ErrorText error={error} />
    </div>
  );
}

/* ───── Step 1: the name ───── */

export function BusinessForm({ name, timezone, organisation, slug, origin }: { name: string; timezone: string; organisation: boolean; slug: string; origin: string }) {
  const router = useRouter();
  const [value, setValue] = React.useState(name);
  const [address, setAddress] = React.useState(slug);
  const addressCheck = address.trim() && address.trim().toLowerCase() !== slug ? checkSlug(address) : null;
  const [zone, setZone] = React.useState(timezone);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const zones = React.useMemo(() => timeZoneOptions(timezone), [timezone]);
  const id = React.useId();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const problem = workspaceNameProblem(value);
    if (problem) return setError(problem);
    if (addressCheck && !addressCheck.ok) return setError(addressCheck.message);
    setBusy(true);
    setError(null);
    const res = await updateWorkspaceProfile({ name: value.trim(), timezone: zone, ...(addressCheck?.ok ? { slug: addressCheck.slug } : {}) });
    if (!res?.data) {
      setBusy(false);
      const msg = res?.serverError ?? "";
      if (msg.startsWith("CODE_USED")) return setError("Another organisation has that web address. Choose another.");
      return setError(res?.validationErrors ? "Check the name and web address, and try again." : payoutErrorMessage(res?.serverError));
    }
    router.push(stepHref("subjects"));
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input id={`${id}-name`} value={value} maxLength={80} onChange={(e) => setValue(e.target.value)} autoFocus aria-describedby={`${id}-name-help`} />
        <p id={`${id}-name-help`} className="text-muted-foreground text-xs">
          {organisation ? "For example Ubuntu Tutors." : "For example Thandi Maths Tutoring."}
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-zone`}>Time zone</Label>
        <select id={`${id}-zone`} value={zone} onChange={(e) => setZone(e.target.value)} className={SELECT}>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z.replace(/_/g, " ")}
            </option>
          ))}
        </select>
        <p className="text-muted-foreground text-xs">Due dates and reminders use this.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-slug`}>Web address</Label>
        <div className="flex items-center gap-1 text-sm">
          <span className="text-muted-foreground">{origin.replace(/^https?:\/\//, "")}/w/</span>
          <Input
            id={`${id}-slug`}
            value={address}
            maxLength={48}
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => setAddress(e.target.value.toLowerCase())}
            className="w-56"
            aria-describedby={`${id}-slug-help`}
            aria-invalid={addressCheck ? !addressCheck.ok : undefined}
          />
        </div>
        <p id={`${id}-slug-help`} className={addressCheck && !addressCheck.ok ? "text-destructive text-xs" : "text-muted-foreground text-xs"}>
          {addressCheck && !addressCheck.ok
            ? addressCheck.message
            : addressCheck?.ok
              ? "Students sign in and families enquire here. Links with the old address stop working."
              : "Where students sign in and families enquire. Lowercase letters, numbers and hyphens."}
        </p>
      </div>
      <ErrorText error={error} />
      <StepButtons step="business" busy={busy} skippable={false} />
    </form>
  );
}

/* ───── Subjects ───── */

/** What the organisation teaches (Workspace.subjects): picked from the curriculum's list or typed. Optional. */
export function SubjectsForm({ current, suggestions }: { current: string[]; suggestions: string[] }) {
  const router = useRouter();
  const id = React.useId();
  const [subjects, setSubjects] = React.useState<string[]>(current);
  const [typed, setTyped] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const has = (s: string) => subjects.some((x) => x.toLowerCase() === s.toLowerCase());

  function add(raw: string) {
    const s = raw.trim().replace(/\s+/g, " ");
    if (!s || has(s)) return;
    if (s.length > MAX_SUBJECT_LENGTH) return setError(`Keep each subject to ${MAX_SUBJECT_LENGTH} characters.`);
    if (subjects.length >= MAX_SUBJECTS) return setError(`Choose up to ${MAX_SUBJECTS} subjects.`);
    setError(null);
    setSubjects((prev) => [...prev, s]);
  }
  const remove = (s: string) => setSubjects((prev) => prev.filter((x) => x !== s));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const list = normalizeSubjects(typed.trim() ? [...subjects, typed] : subjects);
    if (!list) return setError(`Choose up to ${MAX_SUBJECTS} subjects of up to ${MAX_SUBJECT_LENGTH} characters each.`);
    setBusy(true);
    setError(null);
    const res = await updateWorkspaceProfile({ subjects: list });
    if (!res?.data) {
      setBusy(false);
      return setError(res?.validationErrors ? "Check the subjects and try again." : payoutErrorMessage(res?.serverError));
    }
    router.push(stepHref("course"));
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {subjects.length ? (
        <ul aria-label="Your subjects" className="flex flex-wrap gap-2">
          {subjects.map((s) => (
            <li key={s}>
              <button
                type="button"
                onClick={() => remove(s)}
                className="bg-primary text-primary-foreground inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Remove ${s}`}
              >
                {s} <span aria-hidden>×</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {suggestions.filter((s) => !has(s)).length ? (
        <div className="space-y-1.5">
          <p className="text-muted-foreground text-xs">Tap to add</p>
          <div className="flex flex-wrap gap-2">
            {suggestions
              .filter((s) => !has(s))
              .map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => add(s)}
                  className="border-border hover:bg-muted rounded-full border px-3 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  + {s}
                </button>
              ))}
          </div>
        </div>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-other`}>Another subject</Label>
        <div className="flex gap-2">
          <Input
            id={`${id}-other`}
            value={typed}
            maxLength={MAX_SUBJECT_LENGTH}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add(typed);
                setTyped("");
              }
            }}
            className="max-w-xs"
            placeholder="For example Coding"
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              add(typed);
              setTyped("");
            }}
          >
            Add
          </Button>
        </div>
      </div>
      <ErrorText error={error} />
      <StepButtons step="subjects" busy={busy} skippable />
    </form>
  );
}
