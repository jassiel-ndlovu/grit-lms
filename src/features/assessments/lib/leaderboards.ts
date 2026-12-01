/**
 * Leaderboard rules (contracts/leaderboards.md). Pure: no I/O, so
 * scripts/check-leaderboards.ts runs them.
 *
 * A board ranks one score over one period. Ranks are worked out on read:
 * equal scores share a place (1, 2, 2, 4), and students who haven't
 * started are listed apart, not ranked.
 */

import { zonedParts, zonedTime } from "@/features/booking/booking-math";

export type LeaderboardScoreKey = "PRACTICE" | "TASKS" | "TEST" | "POINTS";
export type LeaderboardPeriodKey = "WEEK" | "MONTH" | "DATES" | "ALL";

export const SCORE_LABELS: Record<LeaderboardScoreKey, { title: string; about: string }> = {
  PRACTICE: { title: "Practice effort", about: "Practice questions answered. Ties go to whoever practised on more days." },
  TASKS: { title: "Tasks done", about: "Assignments and tests handed in. Ties go to whoever handed in more on time." },
  TEST: { title: "Test", about: "One test's marks, then the shorter time. Updates while the test is open." },
  POINTS: { title: "Points", about: "Points you give, each with a reason." },
};

export const PERIOD_LABELS: Record<LeaderboardPeriodKey, string> = {
  WEEK: "Each week",
  MONTH: "Each month",
  DATES: "Set dates",
  ALL: "All time",
};

/** Students see this many places, and their own. */
export const TOP_FOR_STUDENTS = 10;
export const TITLE_MAX = 80;
export const REASON_MAX = 120;
export const POINTS_MAX = 1000;
/** Most courses on one board. */
export const COURSES_MAX = 50;

const DAY_MS = 86_400_000;

/* ─── Periods ──────────────────────────────────────────────────────────── */

/** [from, to): from inclusive, to exclusive. Null ends are open. */
export type Range = { from: Date | null; to: Date | null };

/** The span a board counts now, in the workspace's time zone. */
export function periodRange(
  period: LeaderboardPeriodKey,
  now: Date,
  timeZone: string,
  dates: { startsAt: Date | null; endsAt: Date | null } = { startsAt: null, endsAt: null },
): Range {
  const p = zonedParts(now, timeZone);
  if (period === "WEEK") {
    // Monday is the first day: weekday 1. Sunday (0) belongs to the week before.
    const back = (p.weekday + 6) % 7;
    const monday = new Date(Date.UTC(p.y, p.m - 1, p.d - back));
    const next = new Date(monday.getTime() + 7 * DAY_MS);
    return {
      from: zonedTime(monday.getUTCFullYear(), monday.getUTCMonth() + 1, monday.getUTCDate(), 0, timeZone),
      to: zonedTime(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, timeZone),
    };
  }
  if (period === "MONTH") {
    const next = p.m === 12 ? { y: p.y + 1, m: 1 } : { y: p.y, m: p.m + 1 };
    return { from: zonedTime(p.y, p.m, 1, 0, timeZone), to: zonedTime(next.y, next.m, 1, 0, timeZone) };
  }
  if (period === "DATES") return { from: dates.startsAt, to: dates.endsAt };
  return { from: null, to: null };
}

/** The period before the current one, for "last week's top three". WEEK and MONTH only. */
export function previousRange(period: LeaderboardPeriodKey, now: Date, timeZone: string): Range | null {
  if (period !== "WEEK" && period !== "MONTH") return null;
  const current = periodRange(period, now, timeZone);
  // An instant a few hours before this period began lies in the last one.
  return periodRange(period, new Date(current.from!.getTime() - 6 * 3_600_000), timeZone);
}

export const inRange = (at: Date, r: Range) => (!r.from || at >= r.from) && (!r.to || at < r.to);

/** The workspace's calendar day for `at`, as stored in PracticeDay.day (midnight UTC). */
export function dayKey(at: Date, timeZone: string): Date {
  const p = zonedParts(at, timeZone);
  return new Date(Date.UTC(p.y, p.m - 1, p.d));
}

/** PracticeDay rows a range covers: the days whose start falls in it, by the workspace's calendar. */
export function dayRange(r: Range, timeZone: string): { gte?: Date; lt?: Date } {
  return { ...(r.from ? { gte: dayKey(r.from, timeZone) } : {}), ...(r.to ? { lt: dayKey(r.to, timeZone) } : {}) };
}

/** "Each week" boards: "This week", and so on, for the page. */
export function periodText(period: LeaderboardPeriodKey, r: Range, format: (d: Date) => string): string {
  if (period === "WEEK") return "This week";
  if (period === "MONTH") return "This month";
  if (period === "ALL") return "All time";
  if (r.from && r.to) return `${format(r.from)} to ${format(new Date(r.to.getTime() - 1))}`;
  if (r.from) return `From ${format(r.from)}`;
  if (r.to) return `Until ${format(new Date(r.to.getTime() - 1))}`;
  return "All time";
}

/* ─── Names ────────────────────────────────────────────────────────────── */

/** "Thandi Mokoena" reads "Thandi M."; one name stays as it is. */
export function shortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? "Student";
  const last = parts[parts.length - 1];
  return `${parts[0]} ${[...last][0].toUpperCase()}.`;
}

/* ─── Ranking ──────────────────────────────────────────────────────────── */

export type ScoreRow = {
  studentId: string;
  fullName: string;
  /** The main score: higher is better. */
  value: number;
  /** Breaks ties. Higher is better unless the board says otherwise (TEST: time taken). */
  tie: number;
  /** Whether they've started: a 0 from a handed-in test still ranks. */
  started: boolean;
};

export type RankedRow = ScoreRow & { rank: number };

export type Ranking = {
  ranked: RankedRow[];
  /** On the board but not started yet, by name. */
  waiting: ScoreRow[];
};

/** Lower tie breaks first for TEST (less time); higher for the rest. */
export const lowerTieWins = (score: LeaderboardScoreKey) => score === "TEST";

export function rankRows(rows: ScoreRow[], score: LeaderboardScoreKey): Ranking {
  const byName = (a: ScoreRow, b: ScoreRow) => a.fullName.localeCompare(b.fullName);
  const tieSign = lowerTieWins(score) ? 1 : -1;
  const started = rows.filter((r) => r.started).sort((a, b) => b.value - a.value || tieSign * (a.tie - b.tie) || byName(a, b));
  const ranked: RankedRow[] = [];
  started.forEach((r, k) => {
    const prev = ranked[k - 1];
    const same = prev && prev.value === r.value && prev.tie === r.tie;
    ranked.push({ ...r, rank: same ? prev.rank : k + 1 });
  });
  return { ranked, waiting: rows.filter((r) => !r.started).sort(byName) };
}

/**
 * What a student sees: the top places (all who share the last of them) and
 * their own row if it's lower down.
 */
export function studentSlice(ranking: Ranking, studentId: string, top = TOP_FOR_STUDENTS): { rows: RankedRow[]; me: RankedRow | null; waiting: boolean } {
  const cut = ranking.ranked[top - 1]?.rank ?? Infinity;
  const rows = ranking.ranked.filter((r) => r.rank <= cut);
  const me = ranking.ranked.find((r) => r.studentId === studentId) ?? null;
  return { rows, me: me && !rows.includes(me) ? me : null, waiting: ranking.waiting.some((r) => r.studentId === studentId) };
}

/** "1st", "2nd", "3rd", "11th", "22nd". */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
}

/**
 * A parent's line for their child on a board, not the board itself:
 * "3rd of 18", "Joint 3rd of 18" (out of those who've started), "Not
 * started yet", or null when the child isn't on it.
 */
export function placeText(ranking: Ranking, studentId: string): string | null {
  const me = ranking.ranked.find((r) => r.studentId === studentId);
  if (me) {
    const joint = ranking.ranked.filter((r) => r.rank === me.rank).length > 1;
    return `${joint ? "Joint " : ""}${ordinal(me.rank)} of ${ranking.ranked.length}`;
  }
  return ranking.waiting.some((r) => r.studentId === studentId) ? "Not started yet" : null;
}

/* ─── Words ────────────────────────────────────────────────────────────── */

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "12 questions · 3 days", "5 handed in · 4 on time", "17 of 20 · 12 min", "30 points". */
export function rowText(score: LeaderboardScoreKey, row: Pick<ScoreRow, "value" | "tie">, outOf?: number | null): string {
  if (score === "PRACTICE") return `${plural(row.value, "question", "questions")} · ${plural(row.tie, "day", "days")}`;
  if (score === "TASKS") return `${row.value} handed in · ${row.tie} on time`;
  if (score === "POINTS") return plural(row.value, "point", "points");
  const marks = outOf ? `${trim(row.value)} of ${trim(outOf)}` : plural(row.value, "mark", "marks");
  return `${marks} · ${durationText(row.tie)}`;
}

const trim = (n: number) => String(Math.round(n * 10) / 10);

/** Time taken, from seconds: "45 s", "12 min", "1 h 5 min". */
export function durationText(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))} s`;
  const min = Math.round(seconds / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`;
}

/** How often the board page refreshes: often while a competition runs. */
export function refreshMs(score: LeaderboardScoreKey, testOpen: boolean): number {
  return score === "TEST" && testOpen ? 15_000 : 60_000;
}

/** Problems with a board's settings, in words; null when it's fine. */
export function boardProblem(b: {
  title: string;
  score: LeaderboardScoreKey;
  period: LeaderboardPeriodKey;
  courseIds: string[];
  testId?: string | null;
  startsAt?: Date | null;
  endsAt?: Date | null;
}): string | null {
  if (!b.title.trim()) return "Give the board a name.";
  if (b.title.length > TITLE_MAX) return `Keep the name under ${TITLE_MAX} characters.`;
  if (b.score === "TEST") {
    if (!b.testId) return "Choose the test.";
  } else if (!b.courseIds.length) return "Choose at least one course.";
  if (b.courseIds.length > COURSES_MAX) return `A board can cover at most ${COURSES_MAX} courses.`;
  if (b.period === "DATES") {
    if (!b.startsAt || !b.endsAt) return "Choose the first and last day.";
    if (b.endsAt <= b.startsAt) return "The last day must be after the first.";
  }
  return null;
}
