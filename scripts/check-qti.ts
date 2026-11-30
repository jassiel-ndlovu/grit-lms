/**
 * Checks the QTI and Common Cartridge reader (contracts/imports.md,
 * "QTI and Common Cartridge").
 *
 *   npx tsx scripts/check-qti.ts
 *
 * Pure: no database, no network. Small hand-written files in each format
 * (Canvas QTI 1.2, a Common Cartridge question bank, QTI 2.1 with a test,
 * QTI 3) and a zip built here. Every test read must pass the test JSON
 * validator. Exits 1 on any failure.
 */

import { deflateRawSync, inflateRawSync } from "node:zlib";

import { isQtiPath, readQtiPackage } from "../src/features/assessments/lib/qti";
import { parseTestJson, type ImportQuestion } from "../src/features/assessments/lib/test-io";
import { parseXml, textOf, docRoot } from "../src/features/assessments/lib/xml";
import { isZip, readZipText } from "../src/features/assessments/lib/zip";

let failures = 0;
function pass(ok: boolean, name: string, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/* ─── XML ──────────────────────────────────────────────────────────────── */

const doc = parseXml(`<?xml version="1.0"?><!-- c --><a x="1 &amp; 2"><b>x &lt; y</b><![CDATA[<raw>]]><br><c/></a>`);
const a = docRoot(doc)!;
pass(a.name === "a" && a.attrs.x === "1 & 2", "attributes are read and decoded");
pass(textOf(a) === "x < y<raw>", "text, entities and CDATA", textOf(a));
pass(parseXml("<p>one<br>two</p>").children.length === 1, "HTML void elements close themselves");
pass(textOf(parseXml("<p>a</b>b</p>")) === "ab", "a stray closing tag doesn't break the file");
pass(textOf(parseXml("&nbsp;&#8722;&#x3c0;")) === " −π", "HTML and numeric entities");

/* ─── QTI 1.2 (Canvas) ─────────────────────────────────────────────────── */

const meta = (type: string, pts = "1") =>
  `<itemmetadata><qtimetadata><qtimetadatafield><fieldlabel>question_type</fieldlabel><fieldentry>${type}</fieldentry></qtimetadatafield><qtimetadatafield><fieldlabel>points_possible</fieldlabel><fieldentry>${pts}</fieldentry></qtimetadatafield></qtimetadata></itemmetadata>`;
const html = (s: string) => `<material><mattext texttype="text/html">${s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</mattext></material>`;
const label = (id: string, text: string) => `<response_label ident="${id}"><material><mattext texttype="text/plain">${text}</mattext></material></response_label>`;
const correctIf = (resp: string, ...ids: string[]) =>
  `<resprocessing><respcondition continue="No"><conditionvar>${ids.length > 1 ? `<and>${ids.map((i) => `<varequal respident="${resp}">${i}</varequal>`).join("")}<not><varequal respident="${resp}">zz</varequal></not></and>` : `<varequal respident="${resp}">${ids[0]}</varequal>`}</conditionvar><setvar action="Set" varname="SCORE">100</setvar></respcondition></resprocessing>`;

const canvas = `<?xml version="1.0" encoding="UTF-8"?>
<questestinterop xmlns="http://www.imsglobal.org/xsd/ims_qtiasiv1p2">
  <assessment ident="quiz1" title="Algebra quiz">
    <qtimetadata><qtimetadatafield><fieldlabel>qmd_timelimit</fieldlabel><fieldentry>30</fieldentry></qtimetadatafield></qtimetadata>
    <section ident="root_section">
      <item ident="q1" title="Question">${meta("multiple_choice_question", "2")}
        <presentation>${html("<p>Solve <strong>2x = 10</strong>.</p><p><img src='a.png'></p>")}
          <response_lid ident="response1" rcardinality="Single"><render_choice>${label("a1", "x = 5")}${label("a2", "x = 20")}</render_choice></response_lid>
        </presentation>${correctIf("response1", "a1")}
      </item>
      <item ident="q2">${meta("true_false_question")}
        <presentation>${html("<p>0 is even.</p>")}<response_lid ident="response1" rcardinality="Single"><render_choice>${label("t", "True")}${label("f", "False")}</render_choice></response_lid></presentation>${correctIf("response1", "t")}
      </item>
      <item ident="q3">${meta("multiple_answers_question")}
        <presentation>${html("Which are prime?")}<response_lid ident="response1" rcardinality="Multiple"><render_choice>${label("p2", "2")}${label("p4", "4")}${label("p5", "5")}</render_choice></response_lid></presentation>${correctIf("response1", "p2", "p5")}
      </item>
      <item ident="q4">${meta("short_answer_question")}
        <presentation>${html("Capital of SA (seat of government)?")}<response_str ident="response1" rcardinality="Single"><render_fib><response_label ident="answer1" rshuffle="No"/></render_fib></response_str></presentation>
        <resprocessing><respcondition continue="No"><conditionvar><varequal respident="response1">Pretoria</varequal><varequal respident="response1">Tshwane</varequal></conditionvar><setvar action="Set" varname="SCORE">100</setvar></respcondition></resprocessing>
      </item>
      <item ident="q5">${meta("essay_question", "5")}<presentation>${html("Explain why.")}<response_str ident="response1" rcardinality="Single"><render_fib><response_label ident="answer1"/></render_fib></response_str></presentation></item>
      <item ident="q6">${meta("numerical_question")}
        <presentation>${html("Give pi to 2 places.")}<response_str ident="response1" rcardinality="Single"><render_fib fibtype="Decimal"><response_label ident="answer1"/></render_fib></response_str></presentation>
        <resprocessing><respcondition continue="No"><conditionvar><or><and><vargte respident="response1">3.13</vargte><varlte respident="response1">3.15</varlte></and></or></conditionvar><setvar action="Set" varname="SCORE">100</setvar></respcondition></resprocessing>
      </item>
      <item ident="q7">${meta("matching_question")}
        <presentation>${html("Match.")}
          <response_lid ident="response_l1"><material><mattext>2 + 2</mattext></material><render_choice>${label("r1", "4")}${label("r2", "6")}</render_choice></response_lid>
          <response_lid ident="response_l2"><material><mattext>3 + 3</mattext></material><render_choice>${label("r1", "4")}${label("r2", "6")}</render_choice></response_lid>
        </presentation>
        <resprocessing><respcondition><conditionvar><varequal respident="response_l1">r1</varequal></conditionvar><setvar varname="SCORE" action="Add">50</setvar></respcondition><respcondition><conditionvar><varequal respident="response_l2">r2</varequal></conditionvar><setvar varname="SCORE" action="Add">50</setvar></respcondition></resprocessing>
      </item>
      <item ident="q8">${meta("fill_in_multiple_blanks_question")}
        <presentation>${html("Roses are [c1], violets are [c2].")}
          <response_lid ident="response_c1"><material><mattext>c1</mattext></material><render_choice>${label("b1", "red")}</render_choice></response_lid>
          <response_lid ident="response_c2"><material><mattext>c2</mattext></material><render_choice>${label("b2", "blue")}</render_choice></response_lid>
        </presentation>
        <resprocessing><respcondition><conditionvar><varequal respident="response_c1">b1</varequal></conditionvar><setvar action="Add" varname="SCORE">50</setvar></respcondition><respcondition><conditionvar><varequal respident="response_c2">b2</varequal></conditionvar><setvar action="Add" varname="SCORE">50</setvar></respcondition></resprocessing>
      </item>
      <item ident="q9">${meta("calculated_question")}<presentation>${html("Compute [x] + 1.")}<response_str ident="response1"><render_fib/></response_str></presentation></item>
      <item ident="q10">${meta("text_only_question", "0")}<presentation>${html("<p>Read the passage.</p><p>Equation: <img class='equation_image' data-equation-content='x^2 + 1' src='eq.png'></p>")}</presentation></item>
    </section>
  </assessment>
</questestinterop>`;

const r1 = readQtiPackage(new Map([["quiz1/quiz1.xml", canvas]]), "Imported");
const t1 = r1.tests[0];
const q = (k: number) => t1?.questions[k] as ImportQuestion;
pass(r1.tests.length === 1 && t1.title === "Algebra quiz" && t1.timeLimit === 30, "a Canvas quiz becomes one test, with its title and time limit", JSON.stringify(r1.tests.map((t) => [t.title, t.timeLimit])));
pass(t1.questions.length === 9, "every question but the generated-numbers one comes over", String(t1?.questions.length));
pass(q(0).type === "MULTIPLE_CHOICE" && q(0).question === "Solve **2x = 10**." && same(q(0).options, ["x = 5", "x = 20"]) && q(0).answer === "x = 5" && q(0).points === 2, "multiple choice: HTML stem, options, answer and points", JSON.stringify(q(0)));
pass(q(1).type === "TRUE_FALSE" && q(1).answer === "true", "true or false", JSON.stringify(q(1)));
pass(q(2).type === "MULTI_SELECT" && same(q(2).answer, ["2", "5"]), "multiple answers, ignoring the wrong one under not", JSON.stringify(q(2).answer));
pass(q(3).type === "SHORT_ANSWER" && q(3).answer === "Pretoria", "short answer keeps the first accepted answer");
pass(r1.notes.some((n) => /question 4: it accepted 2 answers/.test(n)), "and says so");
pass(q(4).type === "ESSAY" && q(4).points === 5, "essay");
pass(q(5).type === "NUMERIC" && q(5).answer === "3.14", "a numeric range keeps its middle", JSON.stringify(q(5).answer));
pass(q(6).type === "MATCHING" && same(q(6).matchPairs, [{ left: "2 + 2", right: "4" }, { left: "3 + 3", right: "6" }]), "matching", JSON.stringify(q(6).matchPairs));
pass(q(7).type === "FILL_IN_THE_BLANK" && q(7).blankCount === 2 && same(q(7).answer, ["red", "blue"]), "fill in the blanks", JSON.stringify(q(7)));
pass(q(7).question === "Roses are (1) ……, violets are (2) …….", "blanks are numbered in the text", q(7).question);
pass(r1.notes.some((n) => /question 9: questions with generated numbers/.test(n)), "a generated-numbers question is left out with a note");
pass(q(8).type === "NONE" && q(8).points === 0 && q(8).question.includes("$x^2 + 1$"), "text only, with a Canvas equation image as TeX", q(8).question);
pass(r1.notes.some((n) => /^1 picture or recording wasn't brought over/.test(n)), "pictures left behind are counted", r1.notes.join(" | "));

/* ─── Common Cartridge question bank, and Canvas's second copy ────────── */

const ccBank = `<questestinterop><objectbank ident="bank1"><qtimetadata><qtimetadatafield><fieldlabel>title</fieldlabel><fieldentry>Term 1 bank</fieldentry></qtimetadatafield></qtimetadata>
  <item ident="b1"><itemmetadata><qtimetadata><qtimetadatafield><fieldlabel>cc_profile</fieldlabel><fieldentry>cc.multiple_response.v0p1</fieldentry></qtimetadatafield></qtimetadata></itemmetadata>
    <presentation><material><mattext texttype="text/plain">Pick the vowels</mattext></material><response_lid ident="r" rcardinality="Multiple"><render_choice>${label("a", "a")}${label("b", "b")}${label("e", "e")}</render_choice></response_lid></presentation>
    <resprocessing><respcondition title="correct"><conditionvar><and><varequal respident="r">a</varequal><varequal respident="r">e</varequal></and></conditionvar><setvar varname="SCORE" action="Set">SCORE.max</setvar></respcondition><respcondition title="incorrect"><conditionvar><other/></conditionvar><setvar varname="SCORE">0</setvar></respcondition></resprocessing></item>
</objectbank></questestinterop>`;
const manifest = `<manifest><organizations><organization><item><item identifierref="res1"><title>Unit 1 quiz</title></item></item></organization></organizations>
  <resources><resource identifier="res1" type="imsqti_xmlv1p2/imscc_xmlv1p1/assessment"><file href="cc/quiz1.xml"/></resource>
  <resource identifier="w1" type="webcontent"><file href="page.html"/></resource><resource identifier="l1" type="imswl_xmlv1p1"><file href="link.xml"/></resource></resources></manifest>`;
const r2 = readQtiPackage(
  new Map([
    ["imsmanifest.xml", manifest],
    ["cc/quiz1.xml", canvas.replace("Algebra quiz", "CC copy")],
    ["non_cc_assessments/quiz1.xml.qti", canvas],
    ["banks/bank.xml", ccBank],
    ["page.html", "<html/>"],
  ]),
  "Imported",
);
pass(same(r2.tests.map((t) => t.title).sort(), ["Algebra quiz", "Term 1 bank"]), "Canvas's own copy wins and the CC copy isn't imported twice", JSON.stringify(r2.tests.map((t) => t.title)));
pass(same(r2.tests.find((t) => t.title === "Term 1 bank")?.questions[0].answer, ["a", "e"]), "a CC question bank, scored by title and SCORE.max");
pass(r2.notes.some((n) => /also has 2 pages, links and files/.test(n)), "pages and links in the package are mentioned", r2.notes.at(-1));

/* ─── QTI 2.1 with a test ──────────────────────────────────────────────── */

const v2item = (id: string, decls: string, body: string) =>
  `<assessmentItem xmlns="http://www.imsglobal.org/xsd/imsqti_v2p1" identifier="${id}" title="${id}">${decls}<outcomeDeclaration identifier="SCORE" cardinality="single" baseType="float"/><itemBody>${body}</itemBody></assessmentItem>`;
const decl = (id: string, baseType: string, ...values: string[]) =>
  `<responseDeclaration identifier="${id}" cardinality="single" baseType="${baseType}"><correctResponse>${values.map((v) => `<value>${v}</value>`).join("")}</correctResponse></responseDeclaration>`;
const v2 = new Map([
  ["items/choice.xml", v2item("choice", decl("RESPONSE", "identifier", "B"), `<p>Pick <em>the</em> largest.</p><choiceInteraction responseIdentifier="RESPONSE" maxChoices="1"><prompt>Which?</prompt><simpleChoice identifier="A">2</simpleChoice><simpleChoice identifier="B">9<feedbackInline identifier="B">Yes</feedbackInline></simpleChoice></choiceInteraction>`)],
  ["items/num.xml", v2item("num", decl("RESPONSE", "float", "1.5"), `<p>Half of 3 is <textEntryInteraction responseIdentifier="RESPONSE"/>.</p>`)],
  ["items/inline.xml", v2item("inline", decl("R1", "identifier", "c2") + decl("R2", "string", "Paris"), `<p>The sky is <inlineChoiceInteraction responseIdentifier="R1"><inlineChoice identifier="c1">green</inlineChoice><inlineChoice identifier="c2">blue</inlineChoice></inlineChoiceInteraction> and France's capital is <textEntryInteraction responseIdentifier="R2"/>.</p>`)],
  ["items/order.xml", v2item("order", `<responseDeclaration identifier="RESPONSE" cardinality="ordered" baseType="identifier"><correctResponse><value>b</value><value>a</value></correctResponse></responseDeclaration>`, `<orderInteraction responseIdentifier="RESPONSE"><prompt>Smallest first.</prompt><simpleChoice identifier="a">10</simpleChoice><simpleChoice identifier="b">1</simpleChoice></orderInteraction>`)],
  ["items/match.xml", v2item("match", `<responseDeclaration identifier="RESPONSE" cardinality="multiple" baseType="directedPair"><correctResponse><value>L1 R2</value><value>L2 R1</value></correctResponse></responseDeclaration>`, `<matchInteraction responseIdentifier="RESPONSE"><prompt>Match.</prompt><simpleMatchSet><simpleAssociableChoice identifier="L1">cat</simpleAssociableChoice><simpleAssociableChoice identifier="L2">dog</simpleAssociableChoice></simpleMatchSet><simpleMatchSet><simpleAssociableChoice identifier="R1">woof</simpleAssociableChoice><simpleAssociableChoice identifier="R2">meow</simpleAssociableChoice></simpleMatchSet></matchInteraction>`)],
  ["items/two.xml", v2item("two", decl("A", "identifier", "y") + `<responseDeclaration identifier="B" cardinality="single" baseType="string"/>`, `<p>A graph is shown.</p><choiceInteraction responseIdentifier="A" maxChoices="1"><prompt>Is it linear?</prompt><simpleChoice identifier="y">True</simpleChoice><simpleChoice identifier="n">False</simpleChoice></choiceInteraction><extendedTextInteraction responseIdentifier="B"><prompt>Explain.</prompt></extendedTextInteraction>`)],
  ["items/hot.xml", v2item("hot", "", `<hotspotInteraction responseIdentifier="RESPONSE"/>`)],
  ["items/loose.xml", v2item("loose", "", `<p>Upload your work.</p><uploadInteraction responseIdentifier="RESPONSE"/>`)],
  [
    "test.xml",
    `<assessmentTest identifier="t" title="Mixed test"><testPart identifier="p"><assessmentSection identifier="s" title="s">${["choice", "num", "inline", "order", "match", "two", "hot", "missing"].map((n) => `<assessmentItemRef identifier="${n}" href="items/${n}.xml"/>`).join("")}</assessmentSection></testPart></assessmentTest>`,
  ],
]);
const r3 = readQtiPackage(v2, "My package");
const mixed = r3.tests.find((t) => t.title === "Mixed test");
const m = (k: number) => mixed?.questions[k] as ImportQuestion;
pass(mixed?.questions.length === 6, "a QTI 2 test keeps its item order and leaves out what can't come over", String(mixed?.questions.length));
pass(m(0).type === "MULTIPLE_CHOICE" && m(0).question === "Pick *the* largest.\n\nWhich?" && same(m(0).options, ["2", "9"]) && m(0).answer === "9", "choice: stem, prompt, options without feedback", JSON.stringify(m(0)));
pass(m(1).type === "NUMERIC" && m(1).answer === "1.5" && m(1).question === "Half of 3 is …… .", "one numeric text entry", JSON.stringify(m(1)));
pass(m(2).type === "FILL_IN_THE_BLANK" && same(m(2).answer, ["blue", "Paris"]) && m(2).question.includes("(1) ……") && m(2).question.includes("(2) ……"), "inline choice and text entry become blanks", JSON.stringify(m(2)));
pass(m(3).type === "REORDER" && same(m(3).reorderItems, ["1", "10"]), "order");
pass(m(4).type === "MATCHING" && same(m(4).matchPairs, [{ left: "cat", right: "meow" }, { left: "dog", right: "woof" }]), "match");
pass(m(5).type === "NONE" && m(5).subQuestions?.length === 2 && m(5).subQuestions?.[0].type === "TRUE_FALSE" && m(5).subQuestions?.[1].type === "ESSAY", "two interactions become a context with parts", JSON.stringify(m(5)));
pass(r3.notes.some((n) => /question 7: picture questions can't be imported/.test(n)), "a hotspot is left out with a note");
pass(r3.notes.some((n) => /question 8: its file missing\.xml isn't in the package/.test(n)), "a missing item file is named");
pass(r3.tests.some((t) => t.title === "My package" && t.questions[0]?.type === "FILE_UPLOAD"), "items no test names go into one test with the package's name");

/* ─── QTI 3 ────────────────────────────────────────────────────────────── */

const v3 = `<qti-assessment-item xmlns="http://www.imsglobal.org/xsd/imsqtiasi_v3p0" identifier="q" title="Q">
  <qti-response-declaration identifier="RESPONSE" cardinality="multiple" base-type="identifier"><qti-correct-response><qti-value>A</qti-value><qti-value>C</qti-value></qti-correct-response></qti-response-declaration>
  <qti-item-body><p>Even numbers?</p><qti-choice-interaction response-identifier="RESPONSE" max-choices="0"><qti-simple-choice identifier="A">2</qti-simple-choice><qti-simple-choice identifier="B">3</qti-simple-choice><qti-simple-choice identifier="C">4</qti-simple-choice></qti-choice-interaction></qti-item-body></qti-assessment-item>`;
const r4 = readQtiPackage(new Map([["q.xml", v3]]), "QTI 3");
pass(r4.tests[0]?.questions[0]?.type === "MULTI_SELECT" && same(r4.tests[0].questions[0].answer, ["2", "4"]), "QTI 3 spelling reads the same", JSON.stringify(r4.tests[0]?.questions[0]));

/* ─── Every test imports ───────────────────────────────────────────────── */

for (const t of [...r1.tests, ...r2.tests, ...r3.tests, ...r4.tests]) {
  let ok = true;
  let why = "";
  try {
    parseTestJson({ version: 1, title: t.title, dueDate: "2027-01-01T10:00:00.000Z", timeLimit: t.timeLimit, questions: t.questions });
  } catch (e) {
    ok = false;
    why = e instanceof Error ? e.message : String(e);
  }
  pass(ok, `"${t.title}" passes the test file validator`, why);
}
pass(readQtiPackage(new Map([["x.xml", "<not-qti/>"], ["y.txt", "hi"]]), "x").tests.length === 0, "files that aren't QTI give no tests");

/* ─── Zip ──────────────────────────────────────────────────────────────── */

function zip(files: Array<[string, string, boolean]>): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text, deflate] of files) {
    const raw = Buffer.from(text, "utf8");
    const data = deflate ? deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(deflate ? 8 : 0, 10);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt32LE(offset, 42);
    parts.push(local, nameBuf, data);
    central.push(dir, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, end]));
}

const inflate = async (b: Uint8Array) => new Uint8Array(inflateRawSync(b));
void (async () => {
  const bytes = zip([
    ["quiz1/quiz1.xml", canvas, true],
    ["stored.xml", "<a>é</a>", false],
    ["web/page.html", "<html/>", true],
    ["folder/", "", false],
  ]);
  pass(isZip(bytes), "a zip is recognised");
  const files = await readZipText(bytes, inflate, isQtiPath);
  pass(same([...files.keys()], ["quiz1/quiz1.xml", "stored.xml"]), "only the files asked for come out", JSON.stringify([...files.keys()]));
  pass(files.get("quiz1/quiz1.xml") === canvas && files.get("stored.xml") === "<a>é</a>", "deflated and stored files read back exactly");
  pass(readQtiPackage(files, "Zip").tests[0]?.title === "Algebra quiz", "a zipped quiz reads like a loose one");
  let damaged = "";
  await readZipText(bytes.subarray(0, 40), inflate, isQtiPath).catch((e: Error) => (damaged = e.message));
  pass(/can't be read/.test(damaged), "a damaged zip says so", damaged);

  if (failures) {
    console.log(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log("\nAll QTI checks passed.");
})();
