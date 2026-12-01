/**
 * Tests out of QTI files and Common Cartridge packages (contracts/imports.md,
 * "QTI and Common Cartridge"). Pure: takes the package's text files, returns
 * tests in the test JSON shape (./test-io.ts) and what couldn't come over.
 *
 * Reads QTI 1.2 (Canvas, Blackboard, Moodle, Common Cartridge 1.x quizzes
 * and question banks), QTI 2.x and QTI 3. Questions that have no Nexa
 * equivalent (drag-and-drop, hotspots) are left out with a note.
 */

import type { ImportQuestion } from "./test-io";
import { attr as rawAttr, docRoot, elements, find, findAll, isEl, kid, kids, parseXml, textOf, type XNode } from "./xml";

export type QtiTest = {
  title: string;
  /** Minutes, when the package says. */
  timeLimit: number | null;
  questions: ImportQuestion[];
};

export type QtiResult = {
  tests: QtiTest[];
  /** Sentences for the person: what was left out or changed, and why. */
  notes: string[];
};

/** Files worth reading out of a package. */
export const isQtiPath = (path: string) => /\.(xml|qti)$/i.test(path);

const BLANK = "……";

/* ─── Attributes in QTI 2 ("maxChoices") and QTI 3 ("max-choices") ───── */

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const attr = (node: XNode, name: string) => rawAttr(node, name) ?? rawAttr(node, kebab(name));

/* ─── Markdown from (X)HTML ────────────────────────────────────────────── */

type MdCtx = {
  images: number;
  /** Replaces an element (an interaction inside an item body) with text; undefined = the usual. */
  swap?: (node: XNode) => string | undefined;
};

const SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻", "+": "⁺" };
const SUB: Record<string, string> = { "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉" };
const script = (s: string, map: Record<string, string>, mark: string) =>
  s && [...s].every((c) => map[c]) ? [...s].map((c) => map[c]).join("") : `${mark}(${s})`;

function mdNode(node: XNode | string, ctx: MdCtx): string {
  if (typeof node === "string") return node.replace(/\s+/g, " ");
  const swapped = ctx.swap?.(node);
  if (swapped !== undefined) return swapped;
  const inner = () => node.children.map((c) => mdNode(c, ctx)).join("");
  switch (node.name) {
    case "p":
    case "div":
    case "blockquote":
    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6":
    case "pre":
    case "prompt":
    case "qti-prompt":
      return `\n\n${inner().trim()}\n\n`;
    case "br":
      return "\n";
    case "strong":
    case "b": {
      const t = inner().trim();
      return t ? `**${t}**` : "";
    }
    case "em":
    case "i": {
      const t = inner().trim();
      return t ? `*${t}*` : "";
    }
    case "sup":
      return script(inner().trim(), SUP, "^");
    case "sub":
      return script(inner().trim(), SUB, "_");
    case "ul":
    case "ol": {
      const items = elements(node).filter((c) => c.name === "li");
      return `\n\n${items.map((li, k) => `${node.name === "ol" ? `${k + 1}.` : "-"} ${mdNode(li, ctx).trim().replace(/\n+/g, " ")}`).join("\n")}\n\n`;
    }
    case "tr":
      return `\n${elements(node).map((c) => mdNode(c, ctx).trim()).join(" | ")}`;
    case "table":
      return `\n\n${inner().trim()}\n\n`;
    case "img": {
      // Canvas writes equations as images that carry their TeX.
      const tex = attr(node, "data-equation-content") ?? (/equation_image/.test(attr(node, "class") ?? "") ? attr(node, "alt") : undefined);
      if (tex) return `$${tex.trim()}$`;
      ctx.images++;
      return "";
    }
    case "math": {
      const ann = findAll(node, "annotation").find((a) => /tex/i.test(attr(a, "encoding") ?? ""));
      const tex = ann ? textOf(ann).trim() : attr(node, "alttext");
      return tex ? `$${tex}$` : textOf(node).trim();
    }
    case "script":
    case "style":
    case "feedbackinline":
    case "feedbackblock":
    case "modalfeedback":
    case "rubricblock":
      return "";
    default:
      if (/^(qti-)?(feedback|modal-feedback|rubric)/.test(node.name)) return "";
      return inner();
  }
}

/** Markdown from nodes; blank lines kept between blocks, nothing else. */
function md(nodes: Array<XNode | string>, ctx: MdCtx): string {
  const out = nodes
    .map((n) => mdNode(n, ctx))
    .join("")
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return texDelimiters(out);
}

/** Moodle and Nexa's own exports write maths as \( \) and \[ \]; Nexa stores $ and $$. */
export function texDelimiters(text: string): string {
  return text
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, t: string) => `$$${t.trim()}$$`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, t: string) => `$${t.trim()}$`);
}

/** Markdown from a QTI 1.2 `material`: plain text, or escaped HTML. */
function materialMd(material: XNode | undefined, ctx: MdCtx): string {
  if (!material) return "";
  const parts: string[] = [];
  for (const c of elements(material)) {
    if (c.name === "mattext") {
      const text = textOf(c);
      const html = /html/i.test(attr(c, "texttype") ?? "") || /<\/?[a-z][^>]*>/i.test(text);
      parts.push(html ? md(parseXml(text).children, ctx) : texDelimiters(text.trim()));
    } else if (c.name === "matimage" || c.name === "mataudio" || c.name === "matvideo") {
      ctx.images++;
    } else if (c.name === "matbreak") {
      parts.push("\n");
    }
  }
  return parts.join(" ").replace(/ ?\n ?/g, "\n").trim();
}

/* ─── Reading a package ────────────────────────────────────────────────── */

/**
 * Tests from a package's files ("path" → text). `fallbackTitle` names
 * questions that belong to no test, such as a folder of QTI 2 items.
 */
export function readQtiPackage(files: Map<string, string>, fallbackTitle: string): QtiResult {
  const notes: string[] = [];
  const tests: QtiTest[] = [];
  const docs = new Map<string, XNode>();
  for (const [path, text] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    if (!isQtiPath(path)) continue;
    const doc = parseXml(text);
    if (docRoot(doc)) docs.set(path, doc);
  }

  const manifest = [...docs].find(([p]) => /(^|\/)imsmanifest\.xml$/i.test(p))?.[1];
  const titles = manifest ? manifestTitles(manifest) : new Map<string, string>();
  let images = 0;

  // QTI 1.2. Canvas puts each quiz in twice: its own richer copy first.
  const seen = new Set<string>();
  const v1 = [...docs].filter(([, d]) => isEl(docRoot(d), "questestinterop")).sort(([a], [b]) => Number(!/non_cc_assessments/.test(a)) - Number(!/non_cc_assessments/.test(b)));
  for (const [path, doc] of v1) {
    const root = docRoot(doc)!;
    const groups = [...kids(root, "assessment"), ...kids(root, "objectbank")];
    const loose = kids(root, "item");
    if (loose.length) groups.push(root);
    for (const g of groups) {
      const id = attr(g, "ident") ?? "";
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      const title = attr(g, "title") || metaField(g, "title") || titles.get(path) || fileTitle(path);
      const ctx: MdCtx = { images: 0 };
      const questions: ImportQuestion[] = [];
      const items = g === root ? loose : findAll(g, "item");
      items.forEach((item, k) => {
        const r = readV1Item(item, ctx);
        if (r.question) questions.push(r.question);
        for (const n of r.notes) notes.push(`"${title}", question ${k + 1}: ${n}`);
      });
      images += ctx.images;
      const minutes = Number(metaField(g, "qmd_timelimit"));
      if (questions.length) tests.push({ title, timeLimit: Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : null, questions });
      else if (items.length) notes.push(`"${title}" was left out: none of its questions can be imported.`);
    }
  }

  // QTI 2 and 3: tests list their items; items no test names go together.
  const items = new Map([...docs].filter(([, d]) => isEl(docRoot(d), "assessmentitem")).map(([p, d]) => [p, docRoot(d)!]));
  const used = new Set<string>();
  for (const [path, doc] of docs) {
    const root = docRoot(doc)!;
    if (!isEl(root, "assessmenttest")) continue;
    const title = attr(root, "title") || titles.get(path) || fileTitle(path);
    const refs = findAll(root, "assessmentitemref").map((r) => joinPath(path, attr(r, "href") ?? ""));
    const t = v2Test(title, refs.map((p) => [p, items.get(p)] as const), notes);
    refs.forEach((p) => used.add(p));
    images += t.images;
    if (t.test) tests.push(t.test);
  }
  const rest = [...items].filter(([p]) => !used.has(p));
  if (rest.length) {
    const t = v2Test(fallbackTitle, rest, notes);
    images += t.images;
    if (t.test) tests.push(t.test);
  }

  if (images) notes.push(`${images} ${images === 1 ? "picture or recording wasn't" : "pictures and recordings weren't"} brought over. Add ${images === 1 ? "it" : "them"} in the test editor.`);
  if (manifest) {
    const other = otherResources(manifest);
    if (other) notes.push(`The package also has ${other} ${other === 1 ? "page, link or file" : "pages, links and files"}. Only tests are imported.`);
  }
  return { tests, notes };
}

function v2Test(title: string, refs: ReadonlyArray<readonly [string, XNode | undefined]>, notes: string[]): { test: QtiTest | null; images: number } {
  const ctx: MdCtx = { images: 0 };
  const questions: ImportQuestion[] = [];
  refs.forEach(([path, item], k) => {
    if (!item) {
      notes.push(`"${title}", question ${k + 1}: its file ${path.split("/").pop()} isn't in the package.`);
      return;
    }
    const r = readV2Item(item, ctx);
    if (r.question) questions.push(r.question);
    for (const n of r.notes) notes.push(`"${title}", question ${k + 1}: ${n}`);
  });
  if (!questions.length) {
    if (refs.length) notes.push(`"${title}" was left out: none of its questions can be imported.`);
    return { test: null, images: ctx.images };
  }
  return { test: { title, timeLimit: null, questions }, images: ctx.images };
}

const fileTitle = (path: string) => {
  const name = path.split("/").pop()!.replace(/\.(xml|qti)$/gi, "");
  return name.replace(/[_-]+/g, " ").trim() || "Imported test";
};

function joinPath(from: string, href: string): string {
  const parts = from.split("/").slice(0, -1);
  for (const seg of decodeURIComponent(href.split(/[?#]/)[0]).split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

/** Titles the manifest gives its resources' files. */
function manifestTitles(manifest: XNode): Map<string, string> {
  const byRes = new Map<string, string>();
  for (const it of findAll(manifest, "item")) {
    const ref = attr(it, "identifierref");
    const t = kid(it, "title");
    if (ref && t) byRes.set(ref, textOf(t).trim());
  }
  const out = new Map<string, string>();
  for (const res of findAll(manifest, "resource")) {
    const title = byRes.get(attr(res, "identifier") ?? "");
    if (!title) continue;
    for (const f of kids(res, "file")) out.set(joinPath("imsmanifest.xml", attr(f, "href") ?? ""), title);
  }
  return out;
}

/** Resources that aren't tests: pages, links, discussions, files. */
function otherResources(manifest: XNode): number {
  return findAll(manifest, "resource").filter((r) => {
    const type = (attr(r, "type") ?? "").toLowerCase();
    return /webcontent|imswl|imsdt|imsbasiclti|weblink|discussion/.test(type) && !/associatedcontent/.test(type);
  }).length;
}

/** A field from the node's own metadata, not its items'. */
function metaField(node: XNode, label: string): string | undefined {
  for (const m of kids(node, "qtimetadata")) {
    for (const f of kids(m, "qtimetadatafield")) {
      const l = kid(f, "fieldlabel");
      if (l && textOf(l).trim().toLowerCase() === label) return textOf(kid(f, "fieldentry") ?? f).trim();
    }
  }
  return undefined;
}

const points = (raw: string | undefined, fallback = 1) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
};

const isTrueFalse = (texts: string[]) => texts.length === 2 && texts.every((t) => /^(true|false)$/i.test(t.trim()));

/* ─── QTI 1.2 items ────────────────────────────────────────────────────── */

type ItemResult = { question: ImportQuestion | null; notes: string[] };

function readV1Item(item: XNode, ctx: MdCtx): ItemResult {
  const meta = new Map<string, string>();
  const md0 = kid(item, "itemmetadata");
  if (md0) for (const f of findAll(md0, "qtimetadatafield")) meta.set(textOf(kid(f, "fieldlabel") ?? f).trim().toLowerCase(), textOf(kid(f, "fieldentry") ?? f).trim());
  const kind = (meta.get("question_type") ?? meta.get("cc_profile") ?? "").toLowerCase();
  const pres = kid(item, "presentation");
  if (!pres) return { question: null, notes: ["it has no question text."] };

  // The stem: the presentation's own material, not the answers'.
  const stemParts: string[] = [];
  const walk = (n: XNode) => {
    for (const c of elements(n)) {
      if (/^response_/.test(c.name)) continue;
      if (c.name === "material") stemParts.push(materialMd(c, ctx));
      else walk(c);
    }
  };
  walk(pres);
  let stem = stemParts.filter(Boolean).join("\n\n");
  const responses = findAll(pres, "response_lid").concat(findAll(pres, "response_str"), findAll(pres, "response_num"), findAll(pres, "response_grp"));
  responses.sort((a, b) => order(pres, a) - order(pres, b));
  const choices = (resp: XNode) => findAll(resp, "response_label").map((l) => ({ id: attr(l, "ident") ?? "", text: materialMd(find(l, "material"), ctx) }));
  const correct = v1Correct(item);
  const pts = points(meta.get("points_possible") ?? meta.get("cc_weighting"));
  const base = { question: stem, points: pts };
  const notes: string[] = [];

  if (kind.includes("text_only")) return { question: { type: "NONE", question: stem, points: 0 }, notes };
  if (kind.includes("file_upload")) return { question: { ...base, type: "FILE_UPLOAD" }, notes };
  if (kind.includes("calculated") || kind.includes("formula")) return { question: null, notes: ["questions with generated numbers can't be imported."] };
  if (kind.includes("essay") || (!responses.length && stem)) return { question: { ...base, type: "ESSAY", answer: null }, notes };

  if (kind.includes("matching")) {
    const pairs = responses.filter((r) => r.name === "response_lid").map((r) => {
      const right = choices(r).find((c) => correct.get(attr(r, "ident") ?? "")?.has(c.id));
      return { left: materialMd(kid(r, "material"), ctx), right: right?.text ?? "" };
    });
    if (pairs.some((p) => !p.left || !p.right)) return { question: null, notes: ["its matching pairs couldn't be read."] };
    return { question: { ...base, type: "MATCHING", matchPairs: pairs, answer: null }, notes };
  }

  if (kind.includes("fill_in_multiple_blanks") || kind.includes("multiple_dropdowns") || (responses.length > 1 && responses.every((r) => r.name !== "response_num"))) {
    const answers: string[] = [];
    responses.forEach((r, k) => {
      const name = materialMd(kid(r, "material"), ctx) || attr(r, "ident") || "";
      const keys = correct.get(attr(r, "ident") ?? "");
      const opts = choices(r);
      answers.push(opts.find((c) => keys?.has(c.id))?.text ?? [...(keys ?? [])][0] ?? "");
      stem = stem.split(`[${name.replace(/^response_/, "")}]`).join(`(${k + 1}) ${BLANK}`);
    });
    if (answers.some((a) => !a)) notes.push("a blank has no answer set; check it in the editor.");
    return { question: { ...base, question: stem, type: "FILL_IN_THE_BLANK", blankCount: responses.length, answer: answers }, notes };
  }

  const resp = responses[0];
  const keys = correct.get(attr(resp, "ident") ?? "") ?? new Set<string>();
  if (resp.name === "response_num" || kind.includes("numerical")) {
    const exact = [...keys][0] ?? v1Range(item);
    if (exact === undefined) return { question: { ...base, type: "NUMERIC", answer: null }, notes: ["it has no answer set; check it in the editor."] };
    if (!correct.size) notes.push("its answer was a range; the middle of the range was kept.");
    return { question: { ...base, type: "NUMERIC", answer: exact }, notes };
  }
  if (resp.name === "response_str") {
    const accepted = [...keys];
    if (!accepted.length) return { question: { ...base, type: "ESSAY", answer: null }, notes };
    if (accepted.length > 1) notes.push(`it accepted ${accepted.length} answers; only "${accepted[0]}" was kept.`);
    return { question: { ...base, type: "SHORT_ANSWER", answer: accepted[0] }, notes };
  }

  const opts = choices(resp);
  if (!opts.length) return { question: null, notes: ["its options couldn't be read."] };
  const right = opts.filter((o) => keys.has(o.id)).map((o) => o.text);
  const multiple = kind.includes("multiple_answers") || kind.includes("multiple_response") || (attr(resp, "rcardinality") ?? "").toLowerCase() === "multiple";
  if (!right.length) notes.push("it has no correct answer set; choose one in the editor.");
  if (multiple) return { question: { ...base, type: "MULTI_SELECT", options: opts.map((o) => o.text), answer: right }, notes };
  if ((kind.includes("true_false") || !kind) && isTrueFalse(opts.map((o) => o.text))) {
    return { question: { ...base, type: "TRUE_FALSE", answer: right[0] ? right[0].trim().toLowerCase() : null }, notes };
  }
  return { question: { ...base, type: "MULTIPLE_CHOICE", options: opts.map((o) => o.text), answer: right[0] ?? null }, notes };
}

/** Document order of a descendant, for sorting responses back into place. */
function order(root: XNode, target: XNode): number {
  let k = 0;
  let found = -1;
  const walk = (n: XNode) => {
    for (const c of elements(n)) {
      if (found >= 0) return;
      if (c === target) found = k;
      k++;
      walk(c);
    }
  };
  walk(root);
  return found;
}

/** Response ident → the values that score, from the item's resprocessing. */
function v1Correct(item: XNode): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const cond of findAll(item, "respcondition")) {
    const sets = kids(cond, "setvar");
    const title = (attr(cond, "title") ?? "").toLowerCase();
    const scores = sets.some((s) => {
      const v = Number(textOf(s).trim());
      return Number.isFinite(v) ? v > 0 : !/incorrect|wrong/.test(title);
    });
    if (!scores || /incorrect|wrong/.test(title)) continue;
    const cv = kid(cond, "conditionvar");
    if (!cv) continue;
    const walk = (n: XNode, negated: boolean) => {
      for (const c of elements(n)) {
        if (c.name === "not") walk(c, !negated);
        else if (c.name === "varequal" && !negated) {
          const id = attr(c, "respident") ?? "";
          const set = out.get(id) ?? new Set<string>();
          set.add(textOf(c).trim());
          out.set(id, set);
        } else if (c.name === "and" || c.name === "or") walk(c, negated);
      }
    };
    walk(cv, false);
  }
  return out;
}

/** The middle of a numeric answer's range, when it's given as one. */
function v1Range(item: XNode): string | undefined {
  const lo = find(item, "vargte") ?? find(item, "vargt");
  const hi = find(item, "varlte") ?? find(item, "varlt");
  if (!lo || !hi) return undefined;
  const a = Number(textOf(lo));
  const b = Number(textOf(hi));
  return Number.isFinite(a) && Number.isFinite(b) ? String(Math.round(((a + b) / 2) * 1e6) / 1e6) : undefined;
}

/* ─── QTI 2 and 3 items ────────────────────────────────────────────────── */

const SKIPPED: Record<string, string> = {
  gapmatchinteraction: "drag-into-gaps",
  hottextinteraction: "pick-the-words",
  hotspotinteraction: "picture",
  graphicgapmatchinteraction: "picture",
  graphicorderinteraction: "picture",
  graphicassociateinteraction: "picture",
  selectpointinteraction: "picture",
  positionobjectinteraction: "picture",
  associateinteraction: "pairing",
  sliderinteraction: "slider",
  drawinginteraction: "drawing",
  mediainteraction: "recording",
  custominteraction: "custom",
  portablecustominteraction: "custom",
  endattemptinteraction: "hint",
};
const INLINE = ["textentryinteraction", "inlinechoiceinteraction"];
const BLOCK = ["choiceinteraction", "extendedtextinteraction", "matchinteraction", "orderinteraction", "uploadinteraction"];
const iname = (n: XNode) => n.name.replace(/^qti-/, "").replace(/-/g, "");

type Decl = { baseType: string; correct: string[]; mapped: string[] };

function readV2Item(item: XNode, ctx: MdCtx): ItemResult {
  const notes: string[] = [];
  const decls = new Map<string, Decl>();
  for (const d of kids(item, "responseDeclaration")) {
    const correct = kid(d, "correctResponse");
    const mapping = kid(d, "mapping");
    decls.set(attr(d, "identifier") ?? "", {
      baseType: (attr(d, "baseType") ?? "").toLowerCase(),
      correct: correct ? kids(correct, "value").map((v) => textOf(v).trim()) : [],
      mapped: mapping
        ? kids(mapping, "mapEntry")
            .filter((e) => Number(attr(e, "mappedValue")) > 0)
            .map((e) => attr(e, "mapKey") ?? "")
        : [],
    });
  }
  const maxScore = kids(item, "outcomeDeclaration")
    .filter((o) => /^(SCORE|MAXSCORE)$/i.test(attr(o, "identifier") ?? ""))
    .map((o) => Number(attr(o, "normalMaximum") ?? textOf(find(o, "value") ?? o)))
    .find((n) => Number.isFinite(n) && n > 0);
  const body = kid(item, "itemBody");
  if (!body) return { question: null, notes: ["it has no question text."] };

  const interactions: XNode[] = [];
  const collect = (n: XNode) => {
    for (const c of elements(n)) {
      if (/interaction$/.test(iname(c))) interactions.push(c);
      else collect(c);
    }
  };
  collect(body);
  const skipped = interactions.filter((i) => !INLINE.includes(iname(i)) && !BLOCK.includes(iname(i)));
  if (skipped.length) {
    const kinds = [...new Set(skipped.map((i) => SKIPPED[iname(i)] ?? "this kind of"))];
    return { question: null, notes: [`${kinds.join(" and ")} questions can't be imported.`] };
  }

  const inline = interactions.filter((i) => INLINE.includes(iname(i)));
  const blocks = interactions.filter((i) => BLOCK.includes(iname(i)));
  let blank = 0;
  const bodyCtx: MdCtx = {
    images: 0,
    swap: (n) => {
      const k = iname(n);
      if (INLINE.includes(k)) return inline.length === 1 && !blocks.length ? ` ${BLANK} ` : ` (${++blank}) ${BLANK} `;
      if (BLOCK.includes(k)) return "\n\n";
      return undefined;
    },
  };
  const stem = md(body.children, bodyCtx);
  ctx.images += bodyCtx.images;

  const parts: ImportQuestion[] = [];
  if (inline.length) {
    const answers = inline.map((i) => v2InlineAnswer(i, decls.get(attr(i, "responseIdentifier") ?? ""), ctx));
    if (answers.some((a) => !a)) notes.push("a blank has no answer set; check it in the editor.");
    if (inline.length === 1 && iname(inline[0]) === "textentryinteraction") {
      const d = decls.get(attr(inline[0], "responseIdentifier") ?? "");
      const numeric = d && /float|integer/.test(d.baseType);
      const accepted = [...new Set([...(d?.correct ?? []), ...(d?.mapped ?? [])])];
      if (!numeric && accepted.length > 1) notes.push(`it accepted ${accepted.length} answers; only "${accepted[0]}" was kept.`);
      parts.push({ type: numeric ? "NUMERIC" : "SHORT_ANSWER", question: blocks.length ? `${BLANK}` : stem, points: 1, answer: answers[0] || null });
    } else {
      parts.push({ type: "FILL_IN_THE_BLANK", question: blocks.length ? "Fill in the blanks." : stem, points: 1, blankCount: inline.length, answer: answers });
    }
  }
  for (const b of blocks) {
    const r = v2Block(b, decls.get(attr(b, "responseIdentifier") ?? ""), ctx);
    if (!r.question) return { question: null, notes: r.notes };
    notes.push(...r.notes);
    parts.push(r.question);
  }
  if (!parts.length) return { question: stem ? { type: "NONE", question: stem, points: 0 } : null, notes };

  if (parts.length === 1) {
    const only = parts[0];
    const prompt = only.question && only.question !== stem ? only.question : "";
    return {
      question: { ...only, question: [stem, prompt].filter(Boolean).join("\n\n"), points: maxScore !== undefined ? Math.round(maxScore) : only.points },
      notes,
    };
  }
  return { question: { type: "NONE", question: stem, points: 0, subQuestions: parts }, notes };
}

function v2InlineAnswer(i: XNode, d: Decl | undefined, ctx: MdCtx): string {
  const key = d?.correct[0] ?? d?.mapped[0] ?? "";
  if (iname(i) !== "inlinechoiceinteraction") return key;
  const choice = kids(i, "inlineChoice").find((c) => attr(c, "identifier") === key);
  return choice ? md(choice.children, ctx) : "";
}

function v2Block(b: XNode, d: Decl | undefined, ctx: MdCtx): ItemResult {
  const prompt = kid(b, "prompt");
  const question = prompt ? md(prompt.children, ctx) : "";
  const keys = d ? [...d.correct, ...d.mapped] : [];
  const notes: string[] = [];
  switch (iname(b)) {
    case "extendedtextinteraction":
      return { question: { type: "ESSAY", question, points: 1, answer: null }, notes };
    case "uploadinteraction":
      return { question: { type: "FILE_UPLOAD", question, points: 1 }, notes };
    case "choiceinteraction": {
      const opts = kids(b, "simpleChoice").map((c) => ({ id: attr(c, "identifier") ?? "", text: md(c.children, ctx) }));
      if (!opts.length) return { question: null, notes: ["its options couldn't be read."] };
      const right = opts.filter((o) => d?.correct.includes(o.id)).map((o) => o.text);
      if (!right.length) notes.push("it has no correct answer set; choose one in the editor.");
      const max = Number(attr(b, "maxChoices") ?? "1");
      if (max !== 1) return { question: { type: "MULTI_SELECT", question, points: 1, options: opts.map((o) => o.text), answer: right }, notes };
      if (isTrueFalse(opts.map((o) => o.text))) return { question: { type: "TRUE_FALSE", question, points: 1, answer: right[0]?.trim().toLowerCase() ?? null }, notes };
      return { question: { type: "MULTIPLE_CHOICE", question, points: 1, options: opts.map((o) => o.text), answer: right[0] ?? null }, notes };
    }
    case "orderinteraction": {
      const opts = new Map(kids(b, "simpleChoice").map((c) => [attr(c, "identifier") ?? "", md(c.children, ctx)]));
      const ordered = d?.correct.length ? d.correct.map((id) => opts.get(id) ?? "") : [...opts.values()];
      if (!d?.correct.length) notes.push("it has no correct order set; the order in the file was kept.");
      if (ordered.some((t) => !t)) return { question: null, notes: ["its items couldn't be read."] };
      return { question: { type: "REORDER", question, points: 1, reorderItems: ordered, answer: null }, notes };
    }
    case "matchinteraction": {
      const sets = kids(b, "simpleMatchSet");
      const text = new Map(sets.flatMap((s) => kids(s, "simpleAssociableChoice")).map((c) => [attr(c, "identifier") ?? "", md(c.children, ctx)]));
      const pairs = keys.map((k) => k.split(/\s+/)).filter((p) => p.length === 2).map(([l, r]) => ({ left: text.get(l) ?? "", right: text.get(r) ?? "" }));
      if (!pairs.length || pairs.some((p) => !p.left || !p.right)) return { question: null, notes: ["its matching pairs couldn't be read."] };
      return { question: { type: "MATCHING", question, points: 1, matchPairs: pairs, answer: null }, notes };
    }
  }
  return { question: null, notes: ["this kind of question can't be imported."] };
}
