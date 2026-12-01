/**
 * Checks test export to other platforms (Common Cartridge with QTI 1.2).
 *
 *   npx tsx scripts/check-qti-export.ts
 *
 * Pure: no database. Builds a cartridge, zips it, reads the zip back with
 * lib/zip.ts and imports it with lib/qti.ts, so what Nexa writes is what
 * it (and other platforms) can read. Exits 1 on any failure.
 */

import { inflateRawSync } from "node:zlib";

import { readQtiPackage, texDelimiters } from "../src/features/assessments/lib/qti";
import { cartridgeFileName, markdownToHtml, testsToCartridge, xmlEscape, type ExportTest } from "../src/features/assessments/lib/qti-export";
import { isZip, readZipText } from "../src/features/assessments/lib/zip";
import { crc32, writeZip } from "../src/features/assessments/lib/zip-write";
import { parseXml, docRoot } from "../src/features/assessments/lib/xml";

let failures = 0;
function pass(ok: boolean, name: string, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}

/* ─── Pieces ───────────────────────────────────────────────────────────── */

pass(crc32(new TextEncoder().encode("123456789")) === 0xcbf43926, "crc32 matches the standard check value");
pass(xmlEscape(`a<b & "c"`) === "a&lt;b &amp; &quot;c&quot;", "escapes XML");
pass(markdownToHtml("Solve $x^2 = 4$.") === "<p>Solve \\(x^2 = 4\\).</p>", "inline maths becomes \\( \\)", markdownToHtml("Solve $x^2 = 4$."));
pass(markdownToHtml("$$a*b*c$$") === "<p>\\[a*b*c\\]</p>", "display maths keeps its stars", markdownToHtml("$$a*b*c$$"));
pass(markdownToHtml("**Bold** and *it* x<y") === "<p><strong>Bold</strong> and <em>it</em> x&lt;y</p>", "bold, italics and escaping", markdownToHtml("**Bold** and *it* x<y"));
pass(markdownToHtml("- one\n- two") === "<ul><li>one</li><li>two</li></ul>", "lists");
pass(markdownToHtml("line one\nline two\n\nnext") === "<p>line one<br>line two</p><p>next</p>", "paragraphs and line breaks");
pass(markdownToHtml("![graph](https://x.test/g.png)").includes('<img src="https://x.test/g.png"'), "pictures keep their address");
pass(texDelimiters("\\(x\\) and \\[y\\]") === "$x$ and $$y$$", "the importer reads \\( \\) and \\[ \\] as maths");
pass(cartridgeFileName("Term 1: Algebra / test") === "Term-1-Algebra-test.imscc", "a safe file name", cartridgeFileName("Term 1: Algebra / test"));

/* ─── A test, out and back in ──────────────────────────────────────────── */

const test: ExportTest = {
  title: "Algebra & graphs",
  description: "Chapter 3.",
  preTestInstructions: "No calculators.",
  timeLimit: 45,
  labelScheme: [],
  questions: [
    { type: "MULTIPLE_CHOICE", question: "What is $2^3$?", points: 2, options: ["6", "8", "9"], answer: "8" },
    { type: "TRUE_FALSE", question: "Zero is even.", points: 1, answer: "true" },
    { type: "MULTI_SELECT", question: "Pick the primes.", points: 3, options: ["2", "4", "5"], answer: ["2", "5"] },
    { type: "SHORT_ANSWER", question: "Capital of France?", points: 1, answer: "Paris" },
    {
      type: "NONE",
      question: "Use the graph of $f(x) = x^2$.",
      points: 0,
      subQuestions: [
        { type: "ESSAY", question: "Describe the shape.", points: 4 },
        { type: "NUMERIC", question: "f(3)?", points: 2, answer: "9 ± 0.1" },
      ],
    },
    { type: "MATCHING", question: "Match.", points: 2, matchPairs: [{ left: "H", right: "Hydrogen" }, { left: "O", right: "Oxygen" }] },
    { type: "FILE_UPLOAD", question: "Upload your working.", points: 5 },
    { type: "FILL_IN_THE_BLANK", question: "The sky is ___.", points: 1, answer: ["blue"], blankCount: 1 },
  ],
};

const pack = testsToCartridge([test], "Algebra & graphs", "cmx_test1");
pass(pack.files[0][0] === "imsmanifest.xml", "the manifest comes first");
pass(pack.files.every(([, xml]) => docRoot(parseXml(xml)) !== null), "every file is XML");
const manifest = pack.files[0][1];
pass(/imsqti_xmlv1p2\/imscc_xmlv1p1\/assessment/.test(manifest) && /<schemaversion>1\.1\.0</.test(manifest), "a Common Cartridge 1.1 manifest with an assessment");
const assessment = pack.files[1][1];
pass(/cc\.multiple_choice\.v0p1/.test(assessment) && /cc\.true_false\.v0p1/.test(assessment) && /cc\.multiple_response\.v0p1/.test(assessment) && /cc\.fib\.v0p1/.test(assessment) && /cc\.essay\.v0p1/.test(assessment), "uses the cartridge's own question kinds");
pass(!/cc\.(matching|order)/.test(assessment), "no kinds outside the cartridge profile");
pass(/qmd_timelimit<\/fieldlabel><fieldentry>45</.test(assessment), "keeps the time limit");
pass(pack.notes.some((n) => /question 5\.b:.*exact text/.test(n)), "notes the number answer", pack.notes.join(" | "));
pass(pack.notes.some((n) => /question 6.*matching/.test(n)), "notes the matching question");
pass(pack.notes.some((n) => /question 7.*file upload/.test(n)), "notes the file upload");
pass(!pack.notes.some((n) => /question [1-4]:/.test(n)), "no notes for kinds that carry over");

const zip = writeZip(pack.files, new Date("2026-12-01T10:00:00Z"));
pass(isZip(zip), "writes a zip");

async function main() {
  const read = await readZipText(zip, async (b) => new Uint8Array(inflateRawSync(b)), (p) => /\.xml$/i.test(p));
  pass(read.size === pack.files.length && read.get("imsmanifest.xml") === manifest, "the zip reads back byte for byte");

  const back = readQtiPackage(read, "fallback");
  pass(back.tests.length === 1, "imports as one test", String(back.tests.length));
  const t = back.tests[0];
  pass(t?.title === "Algebra & graphs", "keeps the title", t?.title);
  pass(t?.timeLimit === 45, "keeps the time limit on import");
  const qs = t?.questions ?? [];
  pass(qs.length === 9, "every answerable question comes back", String(qs.length));
  const [mc, tf, ms, sa, essay, num, match, upload, fib] = qs;
  pass(mc?.type === "MULTIPLE_CHOICE" && mc.answer === "8" && (mc.options ?? []).join(",") === "6,8,9" && mc.points === 2, "multiple choice, its answer and marks", JSON.stringify(mc));
  pass(/\$2\^3\$/.test(mc?.question ?? ""), "maths comes back as maths", mc?.question);
  pass(/^\*\*1\*\*/.test(mc?.question ?? ""), "the question number leads the text", mc?.question);
  pass(tf?.type === "TRUE_FALSE" && tf.answer === "true", "true or false", JSON.stringify(tf));
  pass(ms?.type === "MULTI_SELECT" && JSON.stringify(ms.answer) === '["2","5"]' && ms.points === 3, "multiple answers", JSON.stringify(ms));
  pass(sa?.type === "SHORT_ANSWER" && sa.answer === "Paris", "short answer", JSON.stringify(sa));
  pass(essay?.type === "ESSAY" && /Use the graph/.test(essay.question) && /\*\*5\.a\*\*/.test(essay.question) && essay.points === 4, "context goes into the first part's text", essay?.question);
  pass(num?.type === "SHORT_ANSWER" && num.answer === "9", "a number comes back as its exact text", JSON.stringify(num));
  pass(match?.type === "ESSAY" && /Hydrogen/.test(match.question), "matching comes back written, with its items", match?.question);
  pass(upload?.type === "FILE_UPLOAD", "Canvas's file upload kind carries over", upload?.type);
  pass(fib?.type === "SHORT_ANSWER" && fib.answer === "blue", "one blank becomes a short answer", JSON.stringify(fib));
  pass(qs.reduce((s, q) => s + (q.points ?? 0), 0) === 21, "marks add up the same", String(qs.reduce((s, q) => s + (q.points ?? 0), 0)));

  // Several tests in one cartridge, and a test that's only information.
  const two = testsToCartridge([test, { title: "Notes only", questions: [{ type: "NONE", question: "Read chapter 4.", points: 0 }] }], "Course", "c2");
  const back2 = readQtiPackage(new Map(two.files), "fallback");
  pass(back2.tests.length === 2 && back2.tests[1].title === "Notes only", "several tests in one package", back2.tests.map((x) => x.title).join(","));

  // Decimal numbering, as past papers use.
  const decimal = testsToCartridge(
    [{ title: "Paper", labelScheme: ["\\arabic*", "\\arabic{enumi}.\\arabic*"], questions: [{ type: "NONE", question: "Question 1", points: 0, subQuestions: [{ type: "ESSAY", question: "Answer 1.1.", points: 2 }, { type: "ESSAY", question: "Answer 1.2.", points: 3 }] }] }],
    "Paper",
  );
  const paperQs = readQtiPackage(new Map(decimal.files), "x").tests[0]?.questions ?? [];
  pass(/\*\*1\.2\*\*/.test(paperQs[1]?.question ?? ""), "numbers follow the test's numbering", paperQs[1]?.question);

  if (failures) {
    console.log(`\n${failures} export check(s) failed.`);
    process.exit(1);
  }
  console.log("\nAll export checks passed.");
}

void main();
