/**
 * The answer sheet for a past paper (contracts/past-papers.md): one line
 * per question the tutor marks, numbered as on the paper.
 *
 *   1.1 2            written, 2 marks
 *   1.2.1 3 maths    a maths answer
 *   2.4 6 photo      a photo of handwritten working
 *   3.1 1 choice B   A to D, with B as the answer (the key is optional)
 *
 * Parents ("1" for "1.1") are made as context blocks. Numbers must run
 * 1, 2, 3 at every level with no gaps, so the decimal label scheme shows
 * the paper's own numbers. Pure, checked in scripts/check-answer-sheet.ts.
 */

export type SheetKind = "written" | "maths" | "photo" | "choice";

export const SHEET_KINDS: Record<SheetKind, { label: string; type: "ESSAY" | "MATH_EXPRESSION" | "FILE_UPLOAD" | "MULTIPLE_CHOICE" }> = {
  written: { label: "Written", type: "ESSAY" },
  maths: { label: "Maths", type: "MATH_EXPRESSION" },
  photo: { label: "Photo of working", type: "FILE_UPLOAD" },
  choice: { label: "A to D", type: "MULTIPLE_CHOICE" },
};

export const CHOICES = ["A", "B", "C", "D"] as const;
export const SHEET_MAX_LINES = 300;
export const SHEET_MAX_MARKS = 100;
export const SHEET_MAX_DEPTH = 4;

export interface SheetNode {
  /** "1.2.1" */
  number: string;
  /** 0 for a parent; a parent's marks are its parts'. */
  marks: number;
  kind: SheetKind | null;
  /** choice only: "A" to "D", or null when the tutor sets it later. */
  key: string | null;
  children: SheetNode[];
}

export interface SheetProblem {
  /** 1-based line, or null for a problem with the whole sheet. */
  line: number | null;
  message: string;
}

export interface ParsedSheet {
  nodes: SheetNode[];
  problems: SheetProblem[];
  /** Questions with marks. */
  answers: number;
  total: number;
}

const KIND_WORDS: Record<string, SheetKind> = {
  written: "written",
  write: "written",
  text: "written",
  maths: "maths",
  math: "maths",
  photo: "photo",
  picture: "photo",
  scan: "photo",
  choice: "choice",
  mcq: "choice",
};

type Line = { line: number; parts: number[]; marks: number; kind: SheetKind; key: string | null };

/** Reads the sheet. Problems are listed, never thrown; `nodes` is empty when there are any. */
export function parseAnswerSheet(text: string): ParsedSheet {
  const problems: SheetProblem[] = [];
  const lines: Line[] = [];
  const raw = text.split(/\r?\n/);
  if (raw.filter((l) => l.trim()).length > SHEET_MAX_LINES) {
    return { nodes: [], problems: [{ line: null, message: `Keep the sheet to ${SHEET_MAX_LINES} lines.` }], answers: 0, total: 0 };
  }

  raw.forEach((rawLine, i) => {
    const line = i + 1;
    // "Question 1.1", "Q1.1" and "1.1." are all fine; "(2)" and "2 marks" too.
    const t = rawLine
      .replace(/#.*$/, "")
      .trim()
      .replace(/^(question|vraag|q)\s*/i, "")
      .replace(/\((\d+)\)/g, "$1")
      .replace(/\bmarks?\b/gi, " ")
      .trim();
    if (!t) return;
    const words = t.split(/[\s,;\t]+/).filter(Boolean);
    const num = words[0].replace(/\.$/, "");
    if (!/^\d{1,2}(\.\d{1,2})*$/.test(num)) {
      problems.push({ line, message: `Line ${line}: start with the question number, like 1.2.` });
      return;
    }
    const parts = num.split(".").map(Number);
    if (parts.some((p) => p < 1)) {
      problems.push({ line, message: `Line ${line}: numbers start at 1.` });
      return;
    }
    if (parts.length > SHEET_MAX_DEPTH) {
      problems.push({ line, message: `Line ${line}: go at most ${SHEET_MAX_DEPTH} levels deep, like 1.2.3.4.` });
      return;
    }
    const marksWord = words[1];
    if (!marksWord || !/^\d{1,3}$/.test(marksWord)) {
      problems.push({ line, message: `Line ${line}: put the marks after ${num}, like "${num} 2".` });
      return;
    }
    const marks = Number(marksWord);
    if (marks < 1 || marks > SHEET_MAX_MARKS) {
      problems.push({ line, message: `Line ${line}: marks go from 1 to ${SHEET_MAX_MARKS}.` });
      return;
    }
    let kind: SheetKind = "written";
    let key: string | null = null;
    const rest = words.slice(2);
    if (rest.length) {
      const k = KIND_WORDS[rest[0].toLowerCase()];
      if (!k) {
        problems.push({ line, message: `Line ${line}: "${rest[0]}" isn't an answer kind. Use written, maths, photo or choice.` });
        return;
      }
      kind = k;
      if (rest.length > 1) {
        const letter = rest[1].toUpperCase().replace(/[().]/g, "");
        if (kind !== "choice" || !(CHOICES as readonly string[]).includes(letter) || rest.length > 2) {
          problems.push({
            line,
            message: kind === "choice" ? `Line ${line}: the answer to a choice is A, B, C or D.` : `Line ${line}: only a choice takes an answer after it.`,
          });
          return;
        }
        key = letter;
      }
    }
    lines.push({ line, parts, marks, kind, key });
  });

  // Same number twice.
  const seen = new Map<string, number>();
  for (const l of lines) {
    const n = l.parts.join(".");
    const before = seen.get(n);
    if (before !== undefined) problems.push({ line: l.line, message: `Line ${l.line}: ${n} is already on line ${before}.` });
    else seen.set(n, l.line);
  }
  // A question with marks can't also have parts.
  for (const l of lines) {
    const n = l.parts.join(".");
    const child = lines.find((o) => o.parts.length > l.parts.length && o.parts.slice(0, l.parts.length).join(".") === n);
    if (child) problems.push({ line: l.line, message: `Line ${l.line}: ${n} has parts (${child.parts.join(".")}), so give the marks to its parts instead.` });
  }
  if (problems.length) return { nodes: [], problems, answers: 0, total: 0 };
  if (!lines.length) return { nodes: [], problems: [{ line: null, message: "Type a line for each question you mark, like 1.1 2." }], answers: 0, total: 0 };

  // Build the tree, in the paper's order whatever order the lines came in.
  const root: SheetNode = { number: "", marks: 0, kind: null, key: null, children: [] };
  const sorted = [...lines].sort((a, b) => compareParts(a.parts, b.parts));
  for (const l of sorted) {
    let at = root;
    for (let d = 0; d < l.parts.length; d++) {
      const number = l.parts.slice(0, d + 1).join(".");
      let next = at.children.find((c) => c.number === number);
      if (!next) {
        next = { number, marks: 0, kind: null, key: null, children: [] };
        at.children.push(next);
      }
      at = next;
    }
    at.marks = l.marks;
    at.kind = l.kind;
    at.key = l.key;
  }

  // Gaps: every level must run 1, 2, 3.
  const gaps: SheetProblem[] = [];
  const walk = (node: SheetNode) => {
    node.children.forEach((c, i) => {
      const last = Number(c.number.split(".").pop());
      if (last !== i + 1) {
        const missing = node.number ? `${node.number}.${i + 1}` : String(i + 1);
        if (!gaps.some((g) => g.message.startsWith(`${missing} `))) {
          gaps.push({ line: null, message: `${missing} is missing. Add it, even for 1 mark, so the numbers match the paper.` });
        }
      }
      walk(c);
    });
  };
  walk(root);
  if (gaps.length) return { nodes: [], problems: gaps, answers: 0, total: 0 };

  const total = lines.reduce((s, l) => s + l.marks, 0);
  return { nodes: root.children, problems: [], answers: lines.length, total };
}

function compareParts(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/** Choice questions whose answer is still to be set, by number. */
export function choicesWithoutKey(nodes: SheetNode[]): string[] {
  const out: string[] = [];
  const walk = (ns: SheetNode[]) =>
    ns.forEach((n) => {
      if (n.kind === "choice" && !n.key) out.push(n.number);
      walk(n.children);
    });
  walk(nodes);
  return out;
}

export interface SheetQuestion {
  question: string;
  type: "NONE" | "ESSAY" | "MATH_EXPRESSION" | "FILE_UPLOAD" | "MULTIPLE_CHOICE";
  points: number;
  options: string[];
  answer: string | null;
  subQuestions: SheetQuestion[];
}

/** The sheet as test questions: parents are context blocks, answers point at the paper. */
export function sheetToQuestions(nodes: SheetNode[]): SheetQuestion[] {
  return nodes.map((n) => {
    if (n.children.length) {
      return { question: `Question ${n.number}: see the paper.`, type: "NONE", points: 0, options: [], answer: null, subQuestions: sheetToQuestions(n.children) };
    }
    const kind = n.kind ?? "written";
    return {
      question: kind === "choice" ? `Choose your answer to ${n.number} on the paper.` : `Answer ${n.number} on the paper.`,
      type: SHEET_KINDS[kind].type,
      points: n.marks,
      options: kind === "choice" ? [...CHOICES] : [],
      answer: kind === "choice" ? n.key : null,
      subQuestions: [],
    };
  });
}

/** True when a test is a past paper: it has a paper file. */
export const isPastPaper = (t: { paperFileUrls?: string[] | null }) => Boolean(t.paperFileUrls?.length);

export interface PaperFile {
  url: string;
  label: string;
}

/** A file's name from its upload URL, without the store's random suffix. */
export function paperFileName(url: string): string {
  try {
    const last = decodeURIComponent(url.split("?")[0]).split("/").pop() ?? url;
    return last.replace(/-[A-Za-z0-9]{20,}(\.[^.]+)$/, "$1");
  } catch {
    return url;
  }
}

/** "Question paper", then each extra file by its name, then the memo. */
export function paperFiles(urls: string[], memoUrls: string[] = []): PaperFile[] {
  return [
    ...urls.map((url, i) => ({ url, label: i === 0 ? "Question paper" : paperFileName(url) })),
    ...memoUrls.map((url, i) => ({ url, label: memoUrls.length === 1 ? "Memo" : `Memo ${i + 1}` })),
  ];
}
