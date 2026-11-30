/**
 * Checks the past-paper answer sheet (contracts/past-papers.md).
 *
 *   npx tsx scripts/check-answer-sheet.ts
 *
 * Pure: no database. Reading lines, the tree, gaps and typos, and the
 * questions it makes, labelled with the decimal scheme. Exits 1 on any
 * failure.
 */

import { choicesWithoutKey, isPastPaper, parseAnswerSheet, sheetToQuestions } from "../src/features/assessments/lib/answer-sheet";
import { LABEL_PRESETS, labelTree } from "../src/lib/enum-labels";

let failures = 0;
function pass(ok: boolean, name: string, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}
const msgs = (t: string) => parseAnswerSheet(t).problems.map((p) => p.message).join(" | ");

/* ─── A normal sheet ───────────────────────────────────────────────────── */

const sheet = parseAnswerSheet(`
1.1 2
1.2.1 3 maths
1.2.2 (4)
2 5 photo
3.1 1 choice B
3.2 1 choice
`);
pass(sheet.problems.length === 0, "a normal sheet reads", msgs("1.1 2"));
pass(sheet.answers === 6 && sheet.total === 16, "counts answers and adds the marks", `${sheet.answers} ${sheet.total}`);
pass(sheet.nodes.map((n) => n.number).join(",") === "1,2,3", "top level is 1, 2, 3");
pass(sheet.nodes[0].children[1].children.map((n) => n.number).join(",") === "1.2.1,1.2.2", "nests 1.2.1 under 1.2");
pass(sheet.nodes[0].marks === 0 && sheet.nodes[0].kind === null, "a parent has no marks of its own");
pass(sheet.nodes[1].kind === "photo" && sheet.nodes[1].marks === 5, "a top-level question can take marks itself");
pass(sheet.nodes[2].children[0].key === "B", "a choice keeps its answer");
pass(choicesWithoutKey(sheet.nodes).join(",") === "3.2", "lists choices still without an answer");

const shuffled = parseAnswerSheet("2.1 3\n1.2 1\n1.1 1\n2.2 2");
pass(shuffled.problems.length === 0 && shuffled.nodes[0].children[0].number === "1.1", "lines in any order come out in the paper's order");

const loose = parseAnswerSheet("Question 1.1 (2)\nQ1.2. 3 marks\n1.3 4 Maths # check the memo");
pass(loose.problems.length === 0 && loose.total === 9, "takes Question, Q, (2), marks and comments", msgs("Question 1.1 (2)\nQ1.2. 3 marks\n1.3 4 Maths # check the memo"));
pass(loose.nodes[0].children[2].kind === "maths", "answer kinds ignore capitals");

/* ─── Problems, with reasons ───────────────────────────────────────────── */

pass(/1\.2 is missing/.test(msgs("1.1 2\n1.3 2")), "a gap is refused with the missing number", msgs("1.1 2\n1.3 2"));
pass(/2 is missing/.test(msgs("1.1 2\n3.1 2")), "a missing top-level question is named", msgs("1.1 2\n3.1 2"));
pass(/already on line 1/.test(msgs("1.1 2\n1.1 3")), "the same number twice is refused", msgs("1.1 2\n1.1 3"));
pass(/has parts/.test(msgs("1 5\n1.1 2")), "marks on a question with parts are refused", msgs("1 5\n1.1 2"));
pass(/put the marks/.test(msgs("1.1")), "a line without marks says how", msgs("1.1"));
pass(/start with the question number/.test(msgs("one 2")), "a line without a number says how", msgs("one 2"));
pass(/isn't an answer kind/.test(msgs("1.1 2 drawing")), "an unknown kind is named", msgs("1.1 2 drawing"));
pass(/A, B, C or D/.test(msgs("1.1 2 choice E")), "a choice answer must be A to D", msgs("1.1 2 choice E"));
pass(/only a choice/.test(msgs("1.1 2 maths B")), "only a choice takes an answer", msgs("1.1 2 maths B"));
pass(/from 1 to 100/.test(msgs("1.1 0")), "marks of 0 are refused", msgs("1.1 0"));
pass(/start at 1/.test(msgs("0.1 2")), "numbers start at 1", msgs("0.1 2"));
pass(/at most 4 levels/.test(msgs("1.1.1.1.1 2")), "five levels are refused", msgs("1.1.1.1.1 2"));
pass(/Type a line/.test(msgs("  \n # only a comment\n")), "an empty sheet says what to type", msgs(""));
pass(parseAnswerSheet("1.1 2\n1.3 2").nodes.length === 0, "a sheet with problems makes no questions");
pass(/300 lines/.test(msgs(Array.from({ length: 301 }, (_, i) => `${i + 1} 1`).join("\n"))), "a very long sheet is refused");

/* ─── The questions it makes ───────────────────────────────────────────── */

const qs = sheetToQuestions(sheet.nodes);
pass(qs[0].type === "NONE" && qs[0].points === 0 && qs[0].subQuestions.length === 2, "a parent becomes a context block");
pass(qs[0].subQuestions[1].subQuestions[0].type === "MATH_EXPRESSION", "maths becomes a maths answer");
pass(qs[1].type === "FILE_UPLOAD", "photo becomes a file upload");
pass(qs[0].subQuestions[0].type === "ESSAY" && qs[0].subQuestions[0].points === 2, "written becomes a written answer with its marks");
const choice = qs[2].subQuestions[0];
pass(choice.type === "MULTIPLE_CHOICE" && choice.options.join("") === "ABCD" && choice.answer === "B", "a choice has A to D and its answer");
pass(qs[2].subQuestions[1].answer === null, "a choice without an answer waits for the tutor");
pass(qs.every(function every(q): boolean { return q.question.trim().length > 0 && q.subQuestions.every(every); }), "every question has text");

const decimal = LABEL_PRESETS.find((p) => p.id === "decimal")!.scheme;
type Q = (typeof qs)[number];
let n = 0;
const ids = new Map<Q, string>();
const idOf = (q: Q) => {
  if (!ids.has(q)) ids.set(q, `q${n++}`);
  return ids.get(q)!;
};
const labels = [...labelTree(qs, decimal, idOf, (q) => q.subQuestions).values()];
pass(labels.join(",") === "1,1.1,1.2,1.2.1,1.2.2,2,3,3.1,3.2", "the decimal scheme shows the paper's numbers", labels.join(","));

pass(isPastPaper({ paperFileUrls: ["https://x/p.pdf"] }) && !isPastPaper({ paperFileUrls: [] }) && !isPastPaper({}), "a past paper is a test with a paper file");

if (failures) {
  console.log(`\n${failures} answer sheet check(s) failed.`);
  process.exit(1);
}
console.log("\nAll answer sheet checks passed.");
