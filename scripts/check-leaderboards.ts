/**
 * Checks the leaderboard rules (contracts/leaderboards.md).
 *
 *   npx tsx scripts/check-leaderboards.ts
 *
 * Pure: no database. Periods in the workspace's time zone, ranking with
 * shared places, what a student sees, names and wording. Exits 1 on any
 * failure.
 */

import {
  boardProblem, dayKey, dayRange, durationText, ordinal, periodRange, placeText, previousRange, rankRows, refreshMs, rowText, shortName, studentSlice,
  type ScoreRow,
} from "../src/features/assessments/lib/leaderboards";

let failures = 0;
function pass(ok: boolean, name: string, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}
const iso = (d: Date | null) => d?.toISOString() ?? "null";

/* ─── Periods ──────────────────────────────────────────────────────────── */

const SA = "Africa/Johannesburg"; // UTC+2, no daylight saving
// Wednesday 2 Dec 2026, 10:00 in Johannesburg.
const wed = new Date("2026-12-02T08:00:00Z");
const week = periodRange("WEEK", wed, SA);
pass(iso(week.from) === "2026-11-29T22:00:00.000Z" && iso(week.to) === "2026-12-06T22:00:00.000Z", "a week runs Monday to Monday, at midnight in the workspace", `${iso(week.from)} ${iso(week.to)}`);
// Sunday 6 Dec, 23:30 in Johannesburg, is still the same week.
const sunLate = periodRange("WEEK", new Date("2026-12-06T21:30:00Z"), SA);
pass(iso(sunLate.from) === iso(week.from), "late on Sunday is still that week");
// Monday 7 Dec, 00:30 in Johannesburg (still Sunday in UTC) is the next week.
const monEarly = periodRange("WEEK", new Date("2026-12-06T22:30:00Z"), SA);
pass(iso(monEarly.from) === "2026-12-06T22:00:00.000Z", "just after midnight on Monday starts a new week, by the workspace's clock");
const month = periodRange("MONTH", wed, SA);
pass(iso(month.from) === "2026-11-30T22:00:00.000Z" && iso(month.to) === "2026-12-31T22:00:00.000Z", "a month runs from the 1st", `${iso(month.from)} ${iso(month.to)}`);
const dec = periodRange("MONTH", new Date("2026-12-20T10:00:00Z"), SA);
pass(iso(dec.to) === "2026-12-31T22:00:00.000Z", "December rolls into January");
const lastWeek = previousRange("WEEK", wed, SA)!;
pass(iso(lastWeek.from) === "2026-11-22T22:00:00.000Z" && iso(lastWeek.to) === iso(week.from), "last week ends where this week starts");
const lastMonth = previousRange("MONTH", wed, SA)!;
pass(iso(lastMonth.from) === "2026-10-31T22:00:00.000Z" && iso(lastMonth.to) === iso(month.from), "last month is November");
pass(previousRange("ALL", wed, SA) === null && previousRange("DATES", wed, SA) === null, "set dates and all time have no last period");
const all = periodRange("ALL", wed, SA);
pass(all.from === null && all.to === null, "all time is open at both ends");
const set = periodRange("DATES", wed, SA, { startsAt: new Date("2026-12-01T00:00:00Z"), endsAt: new Date("2026-12-10T00:00:00Z") });
pass(iso(set.from) === "2026-12-01T00:00:00.000Z", "set dates are used as they are");
// London has daylight saving: 29 Mar 2026 clocks go forward. Monday 30 Mar starts at 23:00 UTC on the 29th.
const ldn = periodRange("WEEK", new Date("2026-04-01T12:00:00Z"), "Europe/London");
pass(iso(ldn.from) === "2026-03-29T23:00:00.000Z", "a week after the clocks change starts at local midnight", iso(ldn.from));

pass(iso(dayKey(new Date("2026-12-01T23:30:00Z"), SA)) === "2026-12-02T00:00:00.000Z", "a practice day is the workspace's calendar day");
const dr = dayRange(week, SA);
pass(iso(dr.gte ?? null) === "2026-11-30T00:00:00.000Z" && iso(dr.lt ?? null) === "2026-12-07T00:00:00.000Z", "a week covers Monday to Sunday's practice days", `${iso(dr.gte ?? null)} ${iso(dr.lt ?? null)}`);

/* ─── Ranking ──────────────────────────────────────────────────────────── */

const row = (id: string, value: number, tie: number, started = true): ScoreRow => ({ studentId: id, fullName: `Name ${id}`, value, tie, started });
const r1 = rankRows([row("a", 10, 2), row("b", 12, 1), row("c", 10, 2), row("d", 10, 3), row("e", 0, 0, false), row("f", 4, 1)], "PRACTICE");
pass(r1.ranked.map((r) => `${r.studentId}${r.rank}`).join(" ") === "b1 d2 a3 c3 f5", "higher first, ties broken, equal rows share a place", r1.ranked.map((r) => `${r.studentId}${r.rank}`).join(" "));
pass(r1.waiting.map((r) => r.studentId).join() === "e", "those who haven't started are listed apart");
const r2 = rankRows([row("a", 18, 600), row("b", 18, 300), row("c", 0, 900)], "TEST");
pass(r2.ranked.map((r) => r.studentId).join() === "b,a,c", "a test breaks ties by less time, and a handed-in 0 still ranks");

const many = rankRows(Array.from({ length: 15 }, (_, k) => row(`s${k}`, 100 - k, 0)), "POINTS");
const s1 = studentSlice(many, "s13", 10);
pass(s1.rows.length === 10 && s1.me?.studentId === "s13" && s1.me.rank === 14, "a student sees the top ten and their own place");
const s2 = studentSlice(many, "s3", 10);
pass(s2.me === null, "their own row isn't repeated when it's in the top ten");
const tied = rankRows([...Array.from({ length: 9 }, (_, k) => row(`t${k}`, 50 - k, 0)), row("x", 5, 0), row("y", 5, 0), row("z", 1, 0)], "POINTS");
pass(studentSlice(tied, "z", 10).rows.length === 11, "everyone sharing tenth place is shown");
pass(studentSlice(r1, "e").waiting, "a student who hasn't started is told so");

/* ─── Words ────────────────────────────────────────────────────────────── */

pass(shortName("Thandi Mokoena") === "Thandi M.", "first name and last initial");
pass(shortName("  Sipho  van der Merwe ") === "Sipho M.", "the last name's initial");
pass(shortName("Lwazi") === "Lwazi", "one name stays as it is");
pass(rowText("PRACTICE", { value: 1, tie: 1 }) === "1 question · 1 day", "practice wording");
pass(rowText("TASKS", { value: 5, tie: 4 }) === "5 handed in · 4 on time", "tasks wording");
pass(rowText("TEST", { value: 17.5, tie: 725 }, 20) === "17.5 of 20 · 12 min", "test wording", rowText("TEST", { value: 17.5, tie: 725 }, 20));
pass(rowText("POINTS", { value: 30, tie: 0 }) === "30 points", "points wording");
pass(durationText(45) === "45 s" && durationText(3900) === "1 h 5 min" && durationText(3600) === "1 h", "durations");
pass(refreshMs("TEST", true) === 15_000 && refreshMs("TEST", false) === 60_000 && refreshMs("PRACTICE", true) === 60_000, "a running competition refreshes every 15 seconds");

/* ─── Settings ─────────────────────────────────────────────────────────── */

const ok = { title: "Weekly effort", score: "PRACTICE" as const, period: "WEEK" as const, courseIds: ["c"] };
pass(boardProblem(ok) === null, "a board with a name and a course is fine");
pass(boardProblem({ ...ok, title: " " }) === "Give the board a name.", "it needs a name");
pass(boardProblem({ ...ok, courseIds: [] }) === "Choose at least one course.", "it needs a course");
pass(boardProblem({ ...ok, score: "TEST", courseIds: [] }) === "Choose the test.", "a test board needs its test");
pass(boardProblem({ ...ok, period: "DATES" }) === "Choose the first and last day.", "set dates need both days");
pass(boardProblem({ ...ok, period: "DATES", startsAt: new Date(2), endsAt: new Date(1) }) === "The last day must be after the first.", "and in order");

/* ─── A parent's view ─────────────────────────────────────────────────── */

pass(["1", "2", "3", "4", "11", "12", "13", "21", "22", "101", "111"].map((n) => ordinal(Number(n))).join(",") === "1st,2nd,3rd,4th,11th,12th,13th,21st,22nd,101st,111th", "ordinals");
const parentRows: ScoreRow[] = [
  { studentId: "a", fullName: "A", value: 9, tie: 1, started: true },
  { studentId: "b", fullName: "B", value: 5, tie: 1, started: true },
  { studentId: "c", fullName: "C", value: 5, tie: 1, started: true },
  { studentId: "d", fullName: "D", value: 0, tie: 0, started: false },
];
const parentRanking = rankRows(parentRows, "PRACTICE");
pass(placeText(parentRanking, "a") === "1st of 3", "a parent sees their child's place out of those who've started", String(placeText(parentRanking, "a")));
pass(placeText(parentRanking, "c") === "Joint 2nd of 3", "a shared place says joint", String(placeText(parentRanking, "c")));
pass(placeText(parentRanking, "d") === "Not started yet", "not started yet");
pass(placeText(parentRanking, "z") === null, "not on the board: nothing");

if (failures) {
  console.log(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll leaderboard checks passed.");
