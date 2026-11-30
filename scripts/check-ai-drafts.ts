/**
 * Checks how AI drafts become questions, lessons and assignments
 * (contracts/viewer.md, "AI help for tutors").
 *
 *   npx tsx scripts/check-ai-drafts.ts
 *
 * Pure: no database, no network. Exits 1 on any failure.
 */

import { parseTestJson } from "../src/features/assessments/lib/test-io";
import { bankNodeToEditor } from "../src/features/assessments/lib/question-bank";
import {
  assignmentBrief, draftToQuestion, feedbackText, isTypableKey, lessonGroup, numericKey, outlineGroups, testImport, type DraftQuestion,
} from "../src/features/assessments/lib/ai-drafts";
import { leftText } from "../src/features/courses/lib/ai-help";
import { draftMarkdown, editableMaths, plainMaths, texParens } from "../src/features/courses/lib/ai-text";
import { blockedBlock, tidyProblem } from "../src/features/lessons/lib/ai-tidy";
import { diagramAlt, diagramFileName, diagramProblem, svgDataUrl, withBackground } from "../src/features/lessons/lib/ai-diagram";
import { notesLessonMarkdown, notesTitle, recapText, transcriptFileProblem, transcriptProblem } from "../src/features/events/lib/ai-notes";
import { CreateLessonsFromDraftSchema } from "../src/features/lessons/schemas";
import { numericMatches } from "../src/features/assessments/lib/numeric";
import { docToMarkdown, markdownToDoc } from "../src/lib/content/markdown";

let failures = 0;
function pass(ok: boolean, name: string, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

const q = (patch: Partial<DraftQuestion>): DraftQuestion => ({
  type: "ESSAY", question: " Q ", points: 3, options: [], correctOptions: [], trueFalse: null, numericAnswer: null, numericTolerance: null, modelAnswer: "", explanation: "", topicCodes: [],
  difficulty: "medium", ...patch,
});

// Questions
const mc = draftToQuestion(q({ type: "MULTIPLE_CHOICE", options: ["a", " b ", "b", "c"], correctOptions: [1] }));
pass(mc.node.answer === "b" && mc.node.options?.join() === "a,b,c" && mc.marked === "nexa" && mc.todo === null, "multiple choice: trimmed options, one key that is an option");
pass(draftToQuestion(q({ type: "MULTIPLE_CHOICE", options: ["a", "b"], correctOptions: [0, 1] })).node.answer === null, "multiple choice with two right answers has no key");
pass(draftToQuestion(q({ type: "MULTIPLE_CHOICE", options: ["a", "b"], correctOptions: [5] })).todo !== null, "an out-of-range key asks the tutor to choose");
pass(draftToQuestion(q({ type: "MULTIPLE_CHOICE", options: ["a"], correctOptions: [0], modelAnswer: "x" })).node.type === "ESSAY", "one option isn't a choice: a written question");
const ms = draftToQuestion(q({ type: "MULTI_SELECT", options: ["a", "b", "c"], correctOptions: [2, 0, 2] }));
pass(Array.isArray(ms.node.answer) && (ms.node.answer as string[]).join() === "c,a", "multi-select key is a list without repeats");
pass(draftToQuestion(q({ type: "TRUE_FALSE", trueFalse: false })).node.answer === "false", "true/false key is a word");
pass(draftToQuestion(q({ type: "TRUE_FALSE" })).todo !== null, "true/false without an answer asks the tutor");

const n = draftToQuestion(q({ type: "NUMERIC", numericAnswer: 3.14, numericTolerance: 0.01 }));
pass(numericMatches("3,15", n.node.answer) && !numericMatches("3.2", n.node.answer), "numeric key with a margin marks as numeric.ts reads it");
pass(numericKey(42, 0) === "42" && numericKey(42, null) === "42", "no margin, no ±");
pass(draftToQuestion(q({ type: "NUMERIC", modelAnswer: "42" })).marked === "tutor", "numeric without a number is marked by the tutor");

pass(isTypableKey("Photosynthesis") && !isTypableKey("") && !isTypableKey("a\nb") && !isTypableKey("\\(x\\)") && !isTypableKey("$x$") && !isTypableKey("x".repeat(61)), "only one short plain line can be a short-answer key");
const short = draftToQuestion(q({ type: "SHORT_ANSWER", modelAnswer: "Pairs of 12.\n\\((x+3)(x+4)\\)", explanation: "Why." }));
pass(short.node.type === "ESSAY" && short.marked === "tutor" && String(short.node.answer).endsWith("Why."), "a worked model answer never marks by exact match");
pass(draftToQuestion(q({ type: "SHORT_ANSWER", modelAnswer: " Pretoria " })).node.answer === "Pretoria", "a short key is trimmed");

const ed = bankNodeToEditor(mc.node, () => "id1");
pass(ed.clientId === "id1" && ed.answer === "b" && ed.bankQuestionId === null && ed.points === 3 && ed.question === "Q", "a draft opens in the editor like any question");

// Tests go through the JSON import's own validator
const all = [mc, ms, n, short].length;
const t = parseTestJson(testImport({ title: " Quiz ", instructions: "", questions: [q({ type: "MULTIPLE_CHOICE", options: ["a", "b"], correctOptions: [0] }), q({ type: "NUMERIC", numericAnswer: 1 }), q({}), q({ type: "TRUE_FALSE", trueFalse: true })] }, new Date("2026-12-01T10:00:00Z")));
pass(t.isActive === false && t.title === "Quiz" && t.totalPoints === 12 && t.questions.length === all && t.preTestInstructions === null, "a drafted test is unpublished and adds up");

// Outlines and lessons
const sections = [
  { title: "One", lessons: [{ title: "", summary: "", topicCodes: [] }, { title: "A", summary: " s ", topicCodes: ["x"] }] },
  { title: "Two", lessons: [{ title: "B", summary: "", topicCodes: [] }] },
];
const groups = outlineGroups(sections, (s, l) => s === 0 && l <= 1);
pass(groups.length === 1 && groups[0].lessons.length === 1 && groups[0].lessons[0].title === "A" && groups[0].lessons[0].description === "s", "only ticked lessons with a title, each under its own section");
const second = outlineGroups(sections, (s, l) => s === 1 && l === 0);
pass(second[0].title === "Two" && second[0].lessons[0].title === "B", "ticks keep their own positions");
const lg = lessonGroup([{ title: "t".repeat(300), summary: "", body: "b".repeat(30_000), topicCodes: [] }]);
pass(lg.title === null && lg.lessons[0].title.length === 120 && lg.lessons[0].description.length === 20_000, "lessons are cut to what a lesson stores");
const id = "cmwpktyo2004linbsxdxk9k9o";
pass(CreateLessonsFromDraftSchema.safeParse({ courseId: id, groups: [...groups, lg] }).success, "the action accepts them");
pass(!CreateLessonsFromDraftSchema.safeParse({ courseId: id, groups: [] }).success, "nothing to add is refused");
const many = { title: "G", lessons: Array.from({ length: 50 }, () => ({ title: "L", description: "", topics: [] })) };
pass(!CreateLessonsFromDraftSchema.safeParse({ courseId: id, groups: [many, many, many] }).success, "more than 100 lessons is refused");

// Assignments
const a = assignmentBrief({ title: "A", brief: "Do it", rubric: [{ criterion: "Method", points: 4 }, { criterion: " ", points: 2 }, { criterion: "Answer", points: 1 }], modelAnswer: "SECRET MEMO" });
pass(a.totalPoints === 5 && a.description.includes("- Answer: 1 mark") && !a.description.includes("SECRET"), "the brief carries the rubric and never the memo");
pass(assignmentBrief({ title: "A", brief: "x", rubric: [], modelAnswer: "" }).totalPoints === 1, "no rubric: 1 mark, as the form's default");

pass(feedbackText({ feedback: " Good. ", nextSteps: ["Check", " "] }) === "Good.\n\nNext steps:\n- Check", "a comment ends with its next steps");
pass(feedbackText({ feedback: "\\(x^2 + 8x\\), not \\(x^2\\); \\(2 \\times 6 = 12\\).", nextSteps: ["Try \\(3\\)"] }) === "x² + 8x, not x²; 2 × 6 = 12.\n\nNext steps:\n- Try 3", "a comment's simple maths reads as typed");
pass(editableMaths("\\(\\frac{1}{2}\\), \\(x^{ab}\\) and \\(\\sqrt{2}\\)") === "$\\frac{1}{2}$, $x^{ab}$ and $\\sqrt{2}$", "maths that needs layout keeps its dollars");
pass(feedbackText({ feedback: "Good.", nextSteps: [] }) === "Good.", "no empty next steps");

// Tidying
const doc = (md: string) => markdownToDoc(md).content ?? [];
pass(blockedBlock(doc("## H\n\nText \\(x\\) and [a link](https://example.test)\n\n- one\n\n> quote\n\n$$x$$")) === null, "text, lists, quotes, links and maths can be tidied");
pass(blockedBlock(doc("| a | b |\n| - | - |\n| 1 | 2 |")) === "a table", "a table stops it");
pass(blockedBlock(doc("Look:\n\n![x](https://example.test/a.png)")) === "an image", "an image stops it");
pass(blockedBlock(doc("```\ncode\n```")) === "code", "code stops it");
pass(tidyProblem(doc("Short"), "Short", true) !== null && tidyProblem([], "x".repeat(12_001), true) !== null, "too short and too long are refused");
pass(tidyProblem(doc("This is long enough to tidy."), "This is long enough to tidy.", false) === null, "ordinary text is accepted");
const round = "## Heading\n\nUse \\(x^2\\) and **bold**.\n\n- one\n- two";
pass(/\$x\^2\$/.test(docToMarkdown(markdownToDoc(round))) && docToMarkdown(markdownToDoc(round)).includes("## Heading"), "text survives the trip to markdown and back");

// Text from the AI
const plain = (from: string, to: string) => pass(plainMaths(from) === to, "plain maths: " + to, plainMaths(from) === to ? "" : plainMaths(from));
plain("Expand \\((x+1)^2\\) and \\(a^{-n}\\)", "Expand (x+1)² and a⁻ⁿ");
plain("Use $a(b+c)=ab+ac$", "Use a(b+c)=ab+ac");
plain("\\(\\frac{x+1}{2} \\times \\sqrt{2}\\)", "(x+1)/2 × √2");
plain("\\(\\frac{x^2}{3}\\) and \\(x^{2n+1}\\)", "x²/3 and x²ⁿ⁺¹");
plain("\\(x^{ab}\\)", "x^(ab)");
plain("\\(\\sin 30^\\circ \\leq \\theta\\)", "sin 30° ≤ θ");
plain("\\(H_2O\\) at \\(25\\,\\text{mL}\\)", "H₂O at 25 mL");
plain("Costs $5 and $10, or R20", "Costs $5 and $10, or R20");
plain("No maths here", "No maths here");
const md = (from: string, to: string, name: string) => pass(draftMarkdown(from) === to, name, draftMarkdown(from) === to ? "" : JSON.stringify(draftMarkdown(from)));
md("One.\nTwo.", "One.\n\nTwo.", "a line of its own is a paragraph of its own");
md("Steps:\n- a\n- b\nThen add.", "Steps:\n\n- a\n- b\n\nThen add.", "text after a list leaves the list");
md("1. a\n   more\n2. b", "1. a\n   more\n2. b", "a list item keeps its own lines");
md("a line wrapped\nin the middle", "a line wrapped\nin the middle", "a wrapped sentence stays whole");
md("| a | b |\n| - | - |\n| 1 | 2 |", "| a | b |\n| - | - |\n| 1 | 2 |", "a table stays whole");
md("So:\n\\[\nx = 1\n+ Y\n\\]\nDone.", "So:\n\n\\[\nx = 1\n+ Y\n\\]\n\nDone.", "display maths stays whole");
md("```\nOne\nTwo\n```", "```\nOne\nTwo\n```", "code stays whole");
pass(texParens("Use $x^2$ for \\$5 and `$a$`") === "Use \\(x^2\\) for \\$5 and `$a$`", "maths goes to the AI in brackets; prices and code don't");
const sent = texParens(docToMarkdown(markdownToDoc("Text $x^2$.\n\n$$y$$")));
pass(!/\$/.test(sent) && docToMarkdown(markdownToDoc(sent)) === docToMarkdown(markdownToDoc("Text $x^2$.\n\n$$y$$")), "and comes back the same", sent);
pass(lessonGroup([{ title: "Expand \\(x^2\\)", summary: "", body: "A.\nB.", topicCodes: [] }]).lessons[0].title === "Expand x²", "titles carry plain maths");

// Session notes
const notes = {
  summary: "S.", keyPoints: [" Halve \\(b\\)\nand square ", ""], questions: [{ question: "Why?", answer: "Because.\nSee." }, { question: " ", answer: "x" }],
  homework: ["Ex 4.2"], followUps: ["Email the parents"], studentRecap: "Well done!\nKeep going.",
};
const lesson = notesLessonMarkdown(notes);
pass(lesson.startsWith("Well done!\n\nKeep going.") &&lesson.includes("- Halve \\(b\\) and square"), "the lesson opens with the recap; a point stays one item", lesson);
pass(lesson.includes("**Why?**\n\nBecause.\n\nSee.") && !lesson.includes("** **") && lesson.includes("## Homework\n\n- Ex 4.2"), "questions and homework");
pass(!lesson.includes("Email the parents") && !recapText(notes).includes("Email the parents") && !lesson.includes("S."), "follow-ups and the summary stay with the tutor");
pass(recapText({ ...notes, studentRecap: "Use \\(x^2\\)." }) === "Use x².\n\nHomework:\n- Ex 4.2", "the copied recap is plain text");
pass(notesLessonMarkdown({ summary: "", keyPoints: [], questions: [], homework: [], followUps: ["x"], studentRecap: "" }) === "", "nothing for students, no lesson text");
pass(CreateLessonsFromDraftSchema.safeParse({ courseId: "c" + "a".repeat(24), groups: [{ title: null, lessons: [{ title: notesTitle("Revision", "25 November"), description: lesson, topics: [] }] }] }).success, "a notes lesson passes the lesson schema");
pass(notesTitle("Solve \\(x^2\\)", "25 November") === "Notes: Solve x², 25 November" && notesTitle("a".repeat(200), "1 May").length === 120, "lesson title, plain and short");
pass(transcriptProblem("x".repeat(199)) !== null && transcriptProblem("x".repeat(200)) === null && transcriptProblem("  ") !== null, "transcript length");
pass(transcriptFileProblem({ name: "class.VTT", size: 10 }) === null && /Recordings/.test(transcriptFileProblem({ name: "class.mp4", size: 10 }) ?? "") && transcriptFileProblem({ name: "a.docx", size: 1 }) !== null, "transcript files");

// Diagrams
pass(diagramFileName("Right-angled triangle: \\(a^2 + b^2\\)") === "right-angled-triangle-a2-b2.svg" && diagramFileName("∑") === "diagram.svg", "diagram file names", diagramFileName("Right-angled triangle: \\(a^2 + b^2\\)"));
pass(diagramAlt("  A  triangle\nwith \\(c^2\\) [50%] ", "T") === "A triangle with c² (50%)" && diagramAlt("", "Cell") === "Cell", "alt text is plain, one line, never a width");
pass(diagramProblem("short") !== null && diagramProblem("A labelled cell diagram") === null && diagramProblem("x".repeat(2001)) !== null, "description length");
const bg = withBackground('<svg viewBox="0 0 10 10"><svg-x/></svg>');
pass(bg.startsWith('<svg viewBox="0 0 10 10"><rect') && bg.split("<rect").length === 2 && withBackground("<p/>") === "<p/>", "one white page behind the diagram");
pass(svgDataUrl("<svg/>") === "data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E", "preview data URL");

pass(leftText("QUESTIONS", { left: 8, limit: 10 }) === "8 of 10 batches of questions left this month", "what's left");
pass(leftText("TIDY", { left: 0, limit: 50 }).startsWith("No tidy-ups left"), "none left");

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
