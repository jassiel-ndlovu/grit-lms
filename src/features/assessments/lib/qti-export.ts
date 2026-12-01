/**
 * Tests out to other platforms: an IMS Common Cartridge 1.1 (.imscc) with
 * each test as a QTI 1.2 assessment, which Canvas, Moodle and Blackboard
 * import. Only the cartridge's own question kinds are used, so every
 * platform reads them; anything else becomes a written question, with a
 * note saying what changed. Pure; checked (and read back through
 * lib/qti.ts) in scripts/check-qti-export.ts.
 */

import { labelTree, normalizeScheme } from "@/lib/enum-labels";

/** A test as exportTestJson gives it (lib/test-io.ts serializeTest). */
export interface ExportQuestion {
  type: string;
  question: string;
  points: number;
  subQuestions?: ExportQuestion[];
  options?: string[];
  answer?: unknown;
  matchPairs?: Array<{ left: string; right: string }>;
  reorderItems?: string[];
  blankCount?: number;
}

export interface ExportTest {
  title: string;
  description?: string;
  preTestInstructions?: string | null;
  timeLimit?: number | null;
  labelScheme?: string[];
  questions: ExportQuestion[];
}

export interface Cartridge {
  /** In zip order: the manifest first. */
  files: Array<[path: string, content: string]>;
  /** What changed on the way out, by test and question number. */
  notes: string[];
}

/* ─── XML and HTML ─────────────────────────────────────────────────────── */

export const xmlEscape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

function inlineHtml(text: string): string {
  // Maths first, so its * and _ aren't read as bold or italics.
  const maths: string[] = [];
  const keep = (tex: string, display: boolean) => {
    maths.push(display ? `\\[${tex}\\]` : `\\(${tex}\\)`);
    return `${maths.length - 1}`;
  };
  let s = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, t: string) => keep(t.trim(), true)).replace(/\$([^$\n]+?)\$/g, (_, t: string) => keep(t.trim(), false));
  s = xmlEscape(s)
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt: string, src: string) => (/^https:\/\//.test(src) ? `<img src="${src}" alt="${alt}">` : alt))
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
  return s.replace(/(\d+)/g, (_, k: string) => xmlEscape(maths[Number(k)]));
}

/** Markdown (as Nexa stores it) to simple HTML; maths becomes \( \) and \[ \]. */
export function markdownToHtml(md: string): string {
  const blocks = md.replace(/\r\n?/g, "\n").trim().split(/\n{2,}/);
  return blocks
    .map((b) => {
      const lines = b.split("\n");
      if (lines.every((l) => /^\s*[-*] /.test(l))) return `<ul>${lines.map((l) => `<li>${inlineHtml(l.replace(/^\s*[-*] /, ""))}</li>`).join("")}</ul>`;
      if (lines.every((l) => /^\s*\d+[.)] /.test(l))) return `<ol>${lines.map((l) => `<li>${inlineHtml(l.replace(/^\s*\d+[.)] /, ""))}</li>`).join("")}</ol>`;
      const h = /^(#{1,6}) (.*)$/.exec(b);
      if (h && lines.length === 1) return `<p><strong>${inlineHtml(h[2])}</strong></p>`;
      return `<p>${lines.map(inlineHtml).join("<br>")}</p>`;
    })
    .filter((b) => b !== "<p></p>")
    .join("");
}

const mat = (md: string) => `<material><mattext texttype="text/html">${xmlEscape(markdownToHtml(md))}</mattext></material>`;
const meta = (fields: Array<[string, string]>) =>
  `<qtimetadata>${fields.map(([l, e]) => `<qtimetadatafield><fieldlabel>${l}</fieldlabel><fieldentry>${xmlEscape(e)}</fieldentry></qtimetadatafield>`).join("")}</qtimetadata>`;
const OUTCOMES = '<outcomes><decvar maxvalue="100" minvalue="0" varname="SCORE" vartype="Decimal"/></outcomes>';
const scores = (cond: string) => `<respcondition continue="No"><conditionvar>${cond}</conditionvar><setvar action="Set" varname="SCORE">100</setvar></respcondition>`;

/* ─── Questions ────────────────────────────────────────────────────────── */

type Item = { profile: string; canvas: string; body: string; processing: string };

const CHOICE_IDS = (n: number) => Array.from({ length: n }, (_, k) => `c${k + 1}`);

function choiceItem(options: string[], right: string[], multiple: boolean): Pick<Item, "body" | "processing"> {
  const ids = CHOICE_IDS(options.length);
  const labels = options.map((o, k) => `<response_label ident="${ids[k]}">${mat(o)}</response_label>`).join("");
  const body = `<response_lid ident="response1" rcardinality="${multiple ? "Multiple" : "Single"}"><render_choice>${labels}</render_choice></response_lid>`;
  const rightIds = options.flatMap((o, k) => (right.includes(o) ? [ids[k]] : []));
  if (!rightIds.length) return { body, processing: OUTCOMES };
  const cond = multiple
    ? `<and>${ids.map((id) => (rightIds.includes(id) ? `<varequal respident="response1">${id}</varequal>` : `<not><varequal respident="response1">${id}</varequal></not>`)).join("")}</and>`
    : `<varequal respident="response1">${rightIds[0]}</varequal>`;
  return { body, processing: OUTCOMES + scores(cond) };
}

const FIB_BODY = '<response_str ident="response1" rcardinality="Single"><render_fib><response_label ident="answer1"/></render_fib></response_str>';

function fibItem(answer: string): Pick<Item, "body" | "processing"> {
  return { body: FIB_BODY, processing: OUTCOMES + scores(`<varequal respident="response1" case="No">${xmlEscape(answer)}</varequal>`) };
}

const essay = (): Item => ({ profile: "cc.essay.v0p1", canvas: "essay_question", body: FIB_BODY, processing: OUTCOMES });

/** One question as a cartridge item, and a note when it had to change. */
function toItem(q: ExportQuestion): { item: Item; stemExtra: string; note: string | null } {
  const answer = q.answer;
  const str = typeof answer === "string" ? answer : answer == null ? "" : String(answer);
  switch (q.type) {
    case "MULTIPLE_CHOICE": {
      const opts = q.options ?? [];
      if (opts.length < 2) return { item: essay(), stemExtra: "", note: "a multiple choice question with fewer than two options became a written question." };
      return { item: { profile: "cc.multiple_choice.v0p1", canvas: "multiple_choice_question", ...choiceItem(opts, str ? [str] : [], false) }, stemExtra: "", note: null };
    }
    case "MULTI_SELECT": {
      const opts = q.options ?? [];
      if (opts.length < 2) return { item: essay(), stemExtra: "", note: "a multiple answers question with fewer than two options became a written question." };
      const right = Array.isArray(answer) ? answer.map(String) : [];
      return { item: { profile: "cc.multiple_response.v0p1", canvas: "multiple_answers_question", ...choiceItem(opts, right, true) }, stemExtra: "", note: null };
    }
    case "TRUE_FALSE": {
      const right = str.toLowerCase() === "true" ? ["True"] : str.toLowerCase() === "false" ? ["False"] : [];
      return { item: { profile: "cc.true_false.v0p1", canvas: "true_false_question", ...choiceItem(["True", "False"], right, false) }, stemExtra: "", note: null };
    }
    case "SHORT_ANSWER":
      return str
        ? { item: { profile: "cc.fib.v0p1", canvas: "short_answer_question", ...fibItem(str) }, stemExtra: "", note: null }
        : { item: essay(), stemExtra: "", note: null };
    case "NUMERIC":
      if (!str) return { item: essay(), stemExtra: "", note: null };
      return {
        item: { profile: "cc.fib.v0p1", canvas: "short_answer_question", ...fibItem(str.replace(/\s*±.*$/, "").trim()) },
        stemExtra: "",
        note: "a number answer is marked as exact text elsewhere, so 0.5 and 1/2 differ and any ± margin is dropped.",
      };
    case "FILL_IN_THE_BLANK": {
      const answers = Array.isArray(answer) ? answer.map(String) : [];
      if (answers.length === 1 && answers[0]) return { item: { profile: "cc.fib.v0p1", canvas: "short_answer_question", ...fibItem(answers[0]) }, stemExtra: "", note: null };
      return { item: essay(), stemExtra: "", note: "a question with several blanks became a written question; mark it by hand." };
    }
    case "MATCHING": {
      const pairs = q.matchPairs ?? [];
      const rights = [...pairs.map((p) => p.right)].sort((a, b) => a.localeCompare(b));
      const extra = pairs.length ? `Match each item:\n\n${pairs.map((p) => `- ${p.left}`).join("\n")}\n\nwith one of:\n\n${rights.map((r) => `- ${r}`).join("\n")}` : "";
      return { item: essay(), stemExtra: extra, note: "a matching question became a written question; mark it by hand." };
    }
    case "REORDER": {
      const items = [...(q.reorderItems ?? [])].sort((a, b) => a.localeCompare(b));
      const extra = items.length ? `Put these in order:\n\n${items.map((r) => `- ${r}`).join("\n")}` : "";
      return { item: essay(), stemExtra: extra, note: "an ordering question became a written question; mark it by hand." };
    }
    case "MATH_EXPRESSION":
      return { item: essay(), stemExtra: "", note: "a maths answer became a written answer; mark it by hand." };
    case "FILE_UPLOAD":
      return { item: { ...essay(), canvas: "file_upload_question" }, stemExtra: "", note: "a file upload became a written answer in most platforms (Canvas keeps the upload)." };
    case "CODE":
      return { item: essay(), stemExtra: "", note: "a code question became a written answer." };
    default:
      return { item: essay(), stemExtra: "", note: null };
  }
}

/* ─── Tests and the package ────────────────────────────────────────────── */

type Leaf = { label: string; q: ExportQuestion; context: string[] };

/** Answerable questions in order, each carrying the text of the context blocks above it. */
function leaves(test: ExportTest): Leaf[] {
  const scheme = normalizeScheme(test.labelScheme);
  const ids = new Map<ExportQuestion, string>();
  const idOf = (q: ExportQuestion) => {
    if (!ids.has(q)) ids.set(q, `q${ids.size}`);
    return ids.get(q)!;
  };
  const labels = labelTree(test.questions, scheme, idOf, (q) => q.subQuestions ?? []);
  const out: Leaf[] = [];
  let pending: string[] = [];
  const walk = (qs: ExportQuestion[]) => {
    for (const q of qs) {
      const label = labels.get(idOf(q)) ?? "";
      const kids = q.subQuestions ?? [];
      if (q.type === "NONE") {
        if (q.question.trim()) pending.push(`**${label}** ${q.question.trim()}`);
        walk(kids);
        continue;
      }
      out.push({ label, q, context: pending });
      pending = [];
      walk(kids);
    }
  };
  walk(test.questions);
  // Context with no question after it: shown as a 0-mark written item.
  if (pending.length) out.push({ label: "", q: { type: "NONE", question: "", points: 0 }, context: pending });
  return out;
}

function assessmentXml(test: ExportTest, ident: string, notes: string[]): string {
  const items = leaves(test).map((leaf, k) => {
    const { item, stemExtra, note } = toItem(leaf.q);
    if (note) notes.push(`"${test.title}", ${leaf.label ? `question ${leaf.label}` : "the last information block"}: ${note}`);
    const own = [leaf.label && leaf.q.question.trim() ? `**${leaf.label}** ${leaf.q.question.trim()}` : leaf.q.question.trim(), stemExtra].filter(Boolean).join("\n\n");
    const stem = [...leaf.context, own].filter(Boolean).join("\n\n");
    const points = Math.max(0, Math.round(leaf.q.points));
    return (
      `<item ident="${ident}_i${k + 1}" title="${xmlEscape(leaf.label ? `Question ${leaf.label}` : `Question ${k + 1}`)}">` +
      `<itemmetadata>${meta([
        ["cc_profile", item.profile],
        ["cc_weighting", String(points)],
        ["question_type", item.canvas],
        ["points_possible", String(points)],
      ])}</itemmetadata>` +
      `<presentation>${mat(stem)}${item.body}</presentation>` +
      `<resprocessing>${item.processing}</resprocessing>` +
      `</item>`
    );
  });
  const fields: Array<[string, string]> = [
    ["cc_profile", "cc.exam.v0p1"],
    ["qmd_assessmenttype", "Examination"],
    ["qmd_scoretype", "Percentage"],
    ["cc_maxattempts", "1"],
  ];
  if (test.timeLimit && test.timeLimit > 0) fields.push(["qmd_timelimit", String(test.timeLimit)]);
  const intro = [test.description?.trim(), test.preTestInstructions?.trim()].filter(Boolean).join("\n\n");
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<questestinterop xmlns="http://www.imsglobal.org/xsd/ims_qtiasiv1p2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.imsglobal.org/xsd/ims_qtiasiv1p2 http://www.imsglobal.org/profile/cc/ccv1p1/ccv1p1_qtiasiv1p2p1_v1p0.xsd">' +
    `<assessment ident="${ident}" title="${xmlEscape(test.title)}">${meta(fields)}` +
    (intro ? `<rubric>${mat(intro)}</rubric>` : "") +
    `<section ident="${ident}_root">${items.join("")}</section></assessment></questestinterop>\n`
  );
}

/** One or more tests as a Common Cartridge. `id` keeps identifiers stable across downloads. */
export function testsToCartridge(tests: ExportTest[], packageTitle: string, id = "nexa"): Cartridge {
  const notes: string[] = [];
  const safe = id.replace(/[^A-Za-z0-9_]/g, "_");
  const res = tests.map((t, k) => ({ t, ident: `${safe}_t${k + 1}`, href: `${safe}_t${k + 1}/assessment.xml` }));
  const files: Array<[string, string]> = res.map(({ t, ident, href }) => [href, assessmentXml(t, ident, notes)]);
  const manifest =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    `<manifest identifier="${safe}_manifest" xmlns="http://www.imsglobal.org/xsd/imsccv1p1/imscp_v1p1" xmlns:lomimscc="http://ltsc.ieee.org/xsd/imsccv1p1/LOM/manifest" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.imsglobal.org/xsd/imsccv1p1/imscp_v1p1 http://www.imsglobal.org/profile/cc/ccv1p1/ccv1p1_imscp_v1p2_v1p0.xsd">` +
    `<metadata><schema>IMS Common Cartridge</schema><schemaversion>1.1.0</schemaversion><lomimscc:lom><lomimscc:general><lomimscc:title><lomimscc:string>${xmlEscape(packageTitle)}</lomimscc:string></lomimscc:title></lomimscc:general></lomimscc:lom></metadata>` +
    `<organizations><organization identifier="${safe}_org" structure="rooted-hierarchy"><item identifier="${safe}_root">` +
    res.map(({ t, ident }) => `<item identifier="${ident}_item" identifierref="${ident}"><title>${xmlEscape(t.title)}</title></item>`).join("") +
    `</item></organization></organizations><resources>` +
    res.map(({ ident, href }) => `<resource identifier="${ident}" type="imsqti_xmlv1p2/imscc_xmlv1p1/assessment"><file href="${href}"/></resource>`).join("") +
    `</resources></manifest>\n`;
  return { files: [["imsmanifest.xml", manifest], ...files], notes };
}

/** A safe file name for the download. */
export const cartridgeFileName = (title: string) => `${title.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "test"}.imscc`;
