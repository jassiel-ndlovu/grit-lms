/**
 * Notes from a session's transcript (contracts/viewer.md, Draft 1.28): the
 * words for the class page's dialog, the lesson students get, and the recap
 * a tutor copies. Pure, so the checks can run without a browser.
 *
 * Follow-ups are for the tutor only: they never go in the lesson or the copy.
 */

import { draftMarkdown, plainMaths } from "@/features/courses/lib/ai-text";

export type SessionNotes = {
  summary: string;
  keyPoints: string[];
  questions: Array<{ question: string; answer: string }>;
  homework: string[];
  followUps: string[];
  studentRecap: string;
};

/** What A's action accepts, and what's worth sending. */
export const TRANSCRIPT_MIN = 200;
export const TRANSCRIPT_MAX = 300_000;
export const TRANSCRIPT_FILE = /\.(vtt|srt|txt)$/i;

/** Why a transcript can't be sent, or null when it can. */
export function transcriptProblem(text: string): string | null {
  const t = text.trim();
  if (!t) return "Paste the transcript, or choose the meeting's transcript file.";
  if (t.length < TRANSCRIPT_MIN) return "That transcript is too short for notes. Paste the whole session.";
  if (t.length > TRANSCRIPT_MAX) return "That transcript is too long. Use one session at a time.";
  return null;
}

/** Why a chosen file can't be read, or null. Audio and video can't be read yet. */
export function transcriptFileProblem(file: { name: string; size: number }): string | null {
  if (!TRANSCRIPT_FILE.test(file.name)) {
    return /\.(mp3|m4a|wav|ogg|mp4|mov|webm|mkv)$/i.test(file.name)
      ? "Recordings can't be read yet. Use the meeting's transcript file (.vtt, .srt or .txt)."
      : "Use the meeting's transcript file (.vtt, .srt or .txt).";
  }
  // A few bytes a character at most; the text itself is checked once read.
  if (file.size > TRANSCRIPT_MAX * 4) return "That file is too big. Use one session's transcript.";
  return null;
}

const clean = (items: readonly string[]) => items.map((s) => s.trim()).filter(Boolean);

/** The lesson's title: "Notes: Quadratics revision, 25 November". */
export function notesTitle(sessionTitle: string, day: string): string {
  const base = `Notes: ${plainMaths(sessionTitle).trim() || "Class"}`;
  const full = day ? `${base}, ${day}` : base;
  return full.length > 120 ? `${full.slice(0, 119)}…` : full;
}

/** The lesson students get: the recap, what was covered, their questions, homework. */
export function notesLessonMarkdown(n: SessionNotes): string {
  const parts: string[] = [];
  if (n.studentRecap.trim()) parts.push(draftMarkdown(n.studentRecap.trim()));
  const points = clean(n.keyPoints);
  if (points.length) parts.push(`## What we covered\n\n${points.map((p) => `- ${oneLine(p)}`).join("\n")}`);
  const qs = n.questions.filter((q) => q.question.trim());
  if (qs.length) parts.push(`## Questions from the class\n\n${qs.map((q) => `**${oneLine(q.question)}**\n\n${draftMarkdown(q.answer.trim())}`).join("\n\n")}`);
  const hw = clean(n.homework);
  if (hw.length) parts.push(`## Homework\n\n${hw.map((h) => `- ${oneLine(h)}`).join("\n")}`);
  const text = parts.join("\n\n");
  return text.length > 20_000 ? `${text.slice(0, 19_999)}…` : text;
}

/** The recap and homework as plain text, to paste in a message. */
export function recapText(n: SessionNotes): string {
  const hw = clean(n.homework);
  return plainMaths([n.studentRecap.trim(), hw.length ? `Homework:\n${hw.map((h) => `- ${oneLine(h)}`).join("\n")}` : ""].filter(Boolean).join("\n\n"));
}

/** A list item stays one item, however the AI broke its lines. */
function oneLine(s: string): string {
  return s.trim().replace(/\s*\n+\s*/g, " ");
}
