"use client";

/**
 * Course fee settings (a/ux/04 §6; billing.md section 3, listFeeSchedules
 * and upsertFeeSchedule). A setting is a course's price, for every student
 * on it or for one student. A monthly one is sent automatically on its
 * billing day; to stop one, give it an end date.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { upsertFeeSchedule } from "@/features/payments/fee-actions";

import { parseRandToCents } from "../lib/admin-billing-ui";
import { payoutErrorMessage } from "../lib/payouts-ui";

export type ScheduleKind = "MONTHLY" | "LESSON_PACK" | "ONCE_OFF";
export const SCHEDULE_KIND: Record<ScheduleKind, string> = { MONTHLY: "Monthly", LESSON_PACK: "Lesson pack", ONCE_OFF: "Once-off" };

export type ScheduleRow = {
  id: string;
  courseId: string;
  learnerId: string | null;
  kind: ScheduleKind;
  amountCents: number;
  lessonsInPack: number | null;
  description: string;
  billingDay: number | null;
  startsOn: string;
  endsOn: string | null;
};

type Course = { id: string; name: string; learners: Array<{ learnerId: string; name: string }> };

const SELECT = "border-input bg-background h-9 w-full rounded-md border px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
const today = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const randText = (cents: number) => (cents / 100).toFixed(2).replace(".", ",").replace(",00", "");

export function FeeScheduleButton({ courses, schedule }: { courses: Course[]; schedule?: ScheduleRow }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      {schedule ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label={`Change ${schedule.description}`}>
          <Pencil aria-hidden className="size-4" />
        </Button>
      ) : (
        <Button type="button" size="sm" onClick={() => setOpen(true)} disabled={courses.length === 0}>
          <Plus aria-hidden className="size-4" /> New fee setting
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>{open ? <ScheduleForm courses={courses} schedule={schedule} onDone={() => setOpen(false)} /> : null}</DialogContent>
      </Dialog>
    </>
  );
}

function ScheduleForm({ courses, schedule, onDone }: { courses: Course[]; schedule?: ScheduleRow; onDone: () => void }) {
  const router = useRouter();
  const ids = React.useId();
  const [courseId, setCourseId] = React.useState(schedule?.courseId ?? courses[0]?.id ?? "");
  const course = courses.find((c) => c.id === courseId);
  const [learnerId, setLearnerId] = React.useState(schedule?.learnerId ?? "");
  const [kind, setKind] = React.useState<ScheduleKind>(schedule?.kind ?? "MONTHLY");
  const [amount, setAmount] = React.useState(schedule ? randText(schedule.amountCents) : "");
  const [lessons, setLessons] = React.useState(schedule?.lessonsInPack ? String(schedule.lessonsInPack) : "");
  const [description, setDescription] = React.useState(schedule?.description ?? (courses[0] ? `${courses[0].name} fee` : ""));
  const [billingDay, setBillingDay] = React.useState(schedule?.billingDay ? String(schedule.billingDay) : "1");
  const [startsOn, setStartsOn] = React.useState(schedule?.startsOn.slice(0, 10) ?? today());
  const [endsOn, setEndsOn] = React.useState(schedule?.endsOn?.slice(0, 10) ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const cents = parseRandToCents(amount);
    if (!courseId) return setError("Choose the course.");
    if (!description.trim()) return setError("Add a description: parents see it on each fee.");
    if (cents == null) return setError("Enter an amount in rand, for example 1430.");
    const day = Number(billingDay);
    if (kind === "MONTHLY" && !(Number.isInteger(day) && day >= 1 && day <= 28)) return setError("Choose a billing day from 1 to 28.");
    const pack = Number(lessons);
    if (kind === "LESSON_PACK" && !(Number.isInteger(pack) && pack > 0)) return setError("Enter how many lessons are in the pack.");
    if (endsOn && endsOn < startsOn) return setError("The end date is before the start date.");
    setBusy(true);
    setError(null);
    const res = await upsertFeeSchedule({
      ...(schedule ? { id: schedule.id } : {}),
      courseId,
      learnerId: learnerId || null,
      kind,
      amountCents: cents,
      lessonsInPack: kind === "LESSON_PACK" ? pack : null,
      description: description.trim(),
      billingDay: kind === "MONTHLY" ? day : null,
      startsOn,
      endsOn: endsOn || null,
    });
    setBusy(false);
    if (!res?.data) return setError(res?.validationErrors ? "Check the fields and try again." : payoutErrorMessage(res?.serverError));
    toast.success(schedule ? "Fee setting saved." : "Fee setting added.");
    onDone();
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <DialogHeader>
        <DialogTitle>{schedule ? "Change a fee setting" : "New fee setting"}</DialogTitle>
        <DialogDescription>
          A course&apos;s price, for every student on it or for one student. A monthly fee is sent to parents automatically on its billing day.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-course`}>Course</Label>
          <select
            id={`${ids}-course`}
            value={courseId}
            disabled={Boolean(schedule)}
            onChange={(e) => {
              setCourseId(e.target.value);
              setLearnerId("");
            }}
            className={SELECT}
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-student`}>For</Label>
          <select id={`${ids}-student`} value={learnerId} onChange={(e) => setLearnerId(e.target.value)} className={SELECT}>
            <option value="">Every student on the course</option>
            {(course?.learners ?? []).map((l) => (
              <option key={l.learnerId} value={l.learnerId}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${ids}-desc`}>Description</Label>
        <Input id={`${ids}-desc`} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} />
      </div>
      <div className="flex flex-wrap gap-4">
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-kind`}>How often</Label>
          <select id={`${ids}-kind`} value={kind} onChange={(e) => setKind(e.target.value as ScheduleKind)} className={`${SELECT} w-40`}>
            {(Object.keys(SCHEDULE_KIND) as ScheduleKind[]).map((k) => (
              <option key={k} value={k}>
                {SCHEDULE_KIND[k]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-amount`}>Amount (R)</Label>
          <Input id={`${ids}-amount`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-32" placeholder="1430" />
        </div>
        {kind === "MONTHLY" ? (
          <div className="space-y-1.5">
            <Label htmlFor={`${ids}-day`}>Billing day</Label>
            <Input id={`${ids}-day`} type="number" min={1} max={28} value={billingDay} onChange={(e) => setBillingDay(e.target.value)} className="w-24" />
          </div>
        ) : null}
        {kind === "LESSON_PACK" ? (
          <div className="space-y-1.5">
            <Label htmlFor={`${ids}-pack`}>Lessons in the pack</Label>
            <Input id={`${ids}-pack`} type="number" min={1} value={lessons} onChange={(e) => setLessons(e.target.value)} className="w-24" />
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-4">
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-start`}>Starts</Label>
          <Input id={`${ids}-start`} type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className="w-44" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-end`}>Ends (optional)</Label>
          <Input id={`${ids}-end`} type="date" value={endsOn} min={startsOn} onChange={(e) => setEndsOn(e.target.value)} className="w-44" />
        </div>
      </div>
      {kind === "MONTHLY" ? <p className="text-muted-foreground text-xs">Billing days stop at 28 so every month has one. To stop the fee, set an end date.</p> : null}
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
