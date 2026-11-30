"use client";

/**
 * Leaderboard controls (contracts/leaderboards.md): the new-board dialog,
 * the page's refresh while a board is live, a board's settings, and
 * giving points.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

import { createLeaderboard, deleteLeaderboard, givePoints, removePoints, updateLeaderboard } from "../leaderboard-actions";
import { PERIOD_LABELS, POINTS_MAX, REASON_MAX, SCORE_LABELS, TITLE_MAX, type LeaderboardPeriodKey, type LeaderboardScoreKey } from "../lib/leaderboards";

const FAILED = "That didn't work. Try again.";
const SCORES: LeaderboardScoreKey[] = ["PRACTICE", "TASKS", "TEST", "POINTS"];
const PERIODS: LeaderboardPeriodKey[] = ["WEEK", "MONTH", "DATES", "ALL"];

type CourseChoice = { id: string; name: string; tests: Array<{ id: string; title: string }> };

/* ─── New leaderboard ──────────────────────────────────────────────────── */

export function NewLeaderboardDialog({ courses }: { courses: CourseChoice[] }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [score, setScore] = React.useState<LeaderboardScoreKey>("PRACTICE");
  const [period, setPeriod] = React.useState<LeaderboardPeriodKey>("WEEK");
  const [chosen, setChosen] = React.useState<Set<string>>(() => new Set(courses.length === 1 ? [courses[0].id] : []));
  const [testId, setTestId] = React.useState("");
  const [startsOn, setStartsOn] = React.useState("");
  const [endsOn, setEndsOn] = React.useState("");
  const [fullNames, setFullNames] = React.useState(false);
  const tests = courses.flatMap((c) => c.tests.map((t) => ({ ...t, course: c.name })));

  function toggle(id: string, on: boolean) {
    setChosen((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function create() {
    setPending(true);
    const r = await createLeaderboard({
      title,
      score,
      period: score === "TEST" ? "ALL" : period,
      courseIds: [...chosen],
      testId: score === "TEST" ? testId || null : null,
      startsOn: period === "DATES" ? startsOn || null : null,
      endsOn: period === "DATES" ? endsOn || null : null,
      fullNames,
    }).catch(() => null);
    setPending(false);
    if (!r?.data) {
      toast.error(r?.serverError ?? FAILED);
      return;
    }
    setOpen(false);
    router.push(`/dashboard/leaderboards/${r.data.id}`);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="brand" size="sm" onClick={() => setOpen(true)}>
        <Plus aria-hidden className="size-4" /> New leaderboard
      </Button>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New leaderboard</DialogTitle>
          <DialogDescription>Everyone on the chosen courses appears. Students see the top ten and their own place.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="lb-title">Name</Label>
            <Input id="lb-title" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} placeholder="Weekly practice challenge" />
          </div>

          <fieldset className="space-y-2">
            <legend className="text-foreground mb-1 text-sm font-medium">What it ranks</legend>
            {SCORES.map((s) => (
              <label key={s} className="border-border has-[:checked]:border-primary flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5">
                <input type="radio" name="lb-score" value={s} checked={score === s} onChange={() => setScore(s)} className="accent-primary mt-1" />
                <span>
                  <span className="text-foreground block text-sm font-medium">{SCORE_LABELS[s].title}</span>
                  <span className="text-muted-foreground block text-xs">{SCORE_LABELS[s].about}</span>
                </span>
              </label>
            ))}
          </fieldset>

          {score === "TEST" ? (
            <div className="space-y-1.5">
              <Label htmlFor="lb-test">Test</Label>
              {tests.length ? (
                <Select value={testId} onValueChange={setTestId}>
                  <SelectTrigger id="lb-test">
                    <SelectValue placeholder="Choose a published test" />
                  </SelectTrigger>
                  <SelectContent>
                    {tests.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.title} · {t.course}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className="text-muted-foreground text-sm">Publish a test first. Its marks show on the board once students may see them.</p>
              )}
            </div>
          ) : (
            <>
              <fieldset className="space-y-1.5">
                <legend className="text-foreground mb-1 text-sm font-medium">Courses</legend>
                <div className="max-h-44 space-y-1.5 overflow-y-auto">
                  {courses.map((c) => (
                    <div key={c.id} className="flex items-center gap-2">
                      <Checkbox id={`lb-c-${c.id}`} checked={chosen.has(c.id)} onCheckedChange={(v) => toggle(c.id, v === true)} />
                      <label htmlFor={`lb-c-${c.id}`} className="text-sm">
                        {c.name}
                      </label>
                    </div>
                  ))}
                </div>
              </fieldset>
              <div className="space-y-1.5">
                <Label htmlFor="lb-period">When it counts</Label>
                <Select value={period} onValueChange={(v) => setPeriod(v as LeaderboardPeriodKey)}>
                  <SelectTrigger id="lb-period">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PERIODS.map((p) => (
                      <SelectItem key={p} value={p}>
                        {PERIOD_LABELS[p]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {period === "WEEK" || period === "MONTH" ? (
                  <p className="text-muted-foreground text-xs">It starts again by itself, and last {period === "WEEK" ? "week" : "month"}&apos;s top three stay on show.</p>
                ) : null}
              </div>
              {period === "DATES" ? (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="lb-from">First day</Label>
                    <Input id="lb-from" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="lb-to">Last day</Label>
                    <Input id="lb-to" type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
                  </div>
                </div>
              ) : null}
            </>
          )}

          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-foreground text-sm font-medium" id="lb-names-label">
                Show full names
              </p>
              <p className="text-muted-foreground text-xs">Off: students see &quot;Thandi M.&quot;</p>
            </div>
            <Switch aria-labelledby="lb-names-label" checked={fullNames} onCheckedChange={setFullNames} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button variant="brand" onClick={() => void create()} disabled={pending}>
            {pending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
            Start the board
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ─── Live refresh ─────────────────────────────────────────────────────── */

/** Refreshes the page's data every `ms` while the tab is in view. */
export function AutoRefresh({ ms }: { ms: number }) {
  const router = useRouter();
  React.useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const t = window.setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [ms, router]);
  return null;
}

/* ─── Settings ─────────────────────────────────────────────────────────── */

export function BoardSettings({ board }: { board: { id: string; title: string; fullNames: boolean; archived: boolean } }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);

  async function update(data: { fullNames?: boolean; archived?: boolean }, done: string) {
    setBusy(true);
    const r = await updateLeaderboard({ id: board.id, ...data }).catch(() => null);
    setBusy(false);
    if (!r?.data) return void toast.error(r?.serverError ?? FAILED);
    toast.success(done);
    router.refresh();
  }

  async function remove() {
    setBusy(true);
    const r = await deleteLeaderboard({ id: board.id }).catch(() => null);
    if (!r?.data) {
      setBusy(false);
      return void toast.error(r?.serverError ?? FAILED);
    }
    toast.success(`Deleted "${board.title}"`);
    router.push("/dashboard/leaderboards");
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-foreground text-sm font-medium" id="lb-full-label">
            Show full names to students
          </p>
          <p className="text-muted-foreground text-xs">Off: they see &quot;Thandi M.&quot; You always see full names.</p>
        </div>
        <Switch aria-labelledby="lb-full-label" checked={board.fullNames} disabled={busy} onCheckedChange={(v) => void update({ fullNames: v }, v ? "Students now see full names." : "Students now see first names and initials.")} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void update({ archived: !board.archived }, board.archived ? "The board is back." : "Archived. Students no longer see it.")}>
          {board.archived ? "Bring it back" : "Archive"}
        </Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirm(true)}>
          <Trash2 aria-hidden className="size-4" /> Delete
        </Button>
      </div>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &quot;{board.title}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>The board and any points given on it are deleted. Practice, hand-ins and marks stay. It can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void remove();
              }}
            >
              {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ─── Points ───────────────────────────────────────────────────────────── */

export function GivePoints({ boardId, students }: { boardId: string; students: Array<{ id: string; fullName: string }> }) {
  const router = useRouter();
  const [chosen, setChosen] = React.useState<Set<string>>(new Set());
  const [points, setPoints] = React.useState("5");
  const [reason, setReason] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const all = chosen.size === students.length && students.length > 0;

  function toggle(id: string, on: boolean) {
    setChosen((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function give() {
    const n = Number(points);
    if (!Number.isInteger(n) || n === 0 || Math.abs(n) > POINTS_MAX) return void toast.error(`Give a whole number of points, up to ${POINTS_MAX}. Use a minus to take points away.`);
    if (!chosen.size) return void toast.error("Choose who gets the points.");
    setPending(true);
    const r = await givePoints({ boardId, studentIds: [...chosen], points: n, reason }).catch(() => null);
    setPending(false);
    if (!r?.data) return void toast.error(r?.serverError ?? FAILED);
    toast.success(`${n > 0 ? "Gave" : "Took"} ${Math.abs(n)} ${Math.abs(n) === 1 ? "point" : "points"} ${n > 0 ? "to" : "from"} ${r.data.given} ${r.data.given === 1 ? "student" : "students"}.`);
    setChosen(new Set());
    setReason("");
    router.refresh();
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
        <div className="space-y-1.5">
          <Label htmlFor="lb-points">Points</Label>
          <Input id="lb-points" type="number" inputMode="numeric" step={1} min={-POINTS_MAX} max={POINTS_MAX} value={points} onChange={(e) => setPoints(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="lb-reason">What for</Label>
          <Input id="lb-reason" value={reason} maxLength={REASON_MAX} onChange={(e) => setReason(e.target.value)} placeholder="Won the spelling bee" />
        </div>
      </div>
      <fieldset className="space-y-1.5">
        <div className="flex items-center justify-between">
          <legend className="text-foreground text-sm font-medium">Who gets them</legend>
          <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => setChosen(all ? new Set() : new Set(students.map((s) => s.id)))}>
            {all ? "Clear" : "Everyone"}
          </Button>
        </div>
        <div className="grid max-h-52 gap-1.5 overflow-y-auto sm:grid-cols-2">
          {students.map((s) => (
            <div key={s.id} className="flex items-center gap-2">
              <Checkbox id={`lb-s-${s.id}`} checked={chosen.has(s.id)} onCheckedChange={(v) => toggle(s.id, v === true)} />
              <label htmlFor={`lb-s-${s.id}`} className="text-sm [overflow-wrap:anywhere]">
                {s.fullName}
              </label>
            </div>
          ))}
        </div>
      </fieldset>
      <Button variant="brand" size="sm" onClick={() => void give()} disabled={pending}>
        {pending ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
        Give points
      </Button>
    </div>
  );
}

export function RemovePointsButton({ boardId, pointsId, label }: { boardId: string; pointsId: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={`Remove ${label}`}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const r = await removePoints({ boardId, pointsId }).catch(() => null);
        setBusy(false);
        if (!r?.data) return void toast.error(r?.serverError ?? FAILED);
        router.refresh();
      }}
    >
      {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Trash2 aria-hidden className="size-4" />}
    </Button>
  );
}
