/**
 * A small, forgiving XML reader for test packages (QTI, Common Cartridge).
 * Pure: no DOM, so it runs in the browser and in check scripts alike.
 *
 * It also reads the HTML fragments those files carry: void elements
 * (`<br>`) close themselves, HTML entities are known, and a stray closing
 * tag closes back to its opener instead of failing the file.
 */

export type XNode = {
  /** Local name, lower case, prefix dropped: "qti:simpleChoice" reads "simplechoice". */
  name: string;
  attrs: Record<string, string>;
  children: Array<XNode | string>;
};

const VOID = new Set(["br", "img", "hr", "input", "meta", "link", "area", "base", "col", "source", "wbr"]);
const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", times: "×", divide: "÷",
  minus: "−", plusmn: "±", deg: "°", le: "≤", ge: "≥", ne: "≠", pi: "π", radic: "√", sup2: "²", sup3: "³", frac12: "½", frac14: "¼",
  frac34: "¾", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", middot: "·", bull: "•", rarr: "→", larr: "←", infin: "∞", micro: "µ",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? all;
  });
}

const localName = (raw: string) => {
  const i = raw.lastIndexOf(":");
  return (i < 0 ? raw : raw.slice(i + 1)).toLowerCase();
};

/** Parses a document or fragment into a root node named "#root". */
export function parseXml(text: string): XNode {
  const root: XNode = { name: "#root", attrs: {}, children: [] };
  const stack: XNode[] = [root];
  const top = () => stack[stack.length - 1];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const lt = text.indexOf("<", i);
    if (lt < 0) {
      pushText(top(), text.slice(i));
      break;
    }
    if (lt > i) pushText(top(), text.slice(i, lt));
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      i = end < 0 ? n : end + 3;
    } else if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt + 9);
      top().children.push(text.slice(lt + 9, end < 0 ? n : end));
      i = end < 0 ? n : end + 3;
    } else if (text[lt + 1] === "?" || text[lt + 1] === "!") {
      const end = text.indexOf(">", lt);
      i = end < 0 ? n : end + 1;
    } else if (text[lt + 1] === "/") {
      const end = text.indexOf(">", lt);
      const name = localName(text.slice(lt + 2, end < 0 ? n : end).trim());
      // Close back to the matching opener; a closer with none is ignored.
      const at = stack.map((s) => s.name).lastIndexOf(name);
      if (at > 0) stack.length = at;
      i = end < 0 ? n : end + 1;
    } else {
      const end = tagEnd(text, lt + 1);
      const body = text.slice(lt + 1, end);
      const selfClosing = body.endsWith("/");
      const m = /^([^\s/>]+)([\s\S]*?)\/?$/.exec(body);
      if (!m) {
        pushText(top(), "<");
        i = lt + 1;
        continue;
      }
      const node: XNode = { name: localName(m[1]), attrs: readAttrs(m[2]), children: [] };
      top().children.push(node);
      if (!selfClosing && !VOID.has(node.name)) stack.push(node);
      i = end + 1;
    }
  }
  return root;
}

/** The index of the tag's closing ">", skipping any inside quoted attribute values. */
function tagEnd(text: string, from: number): number {
  let quote: string | null = null;
  for (let j = from; j < text.length; j++) {
    const c = text[j];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return j;
  }
  return text.length;
}

function readAttrs(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([^\s=]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out[localName(m[1])] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  return out;
}

function pushText(node: XNode, raw: string) {
  if (raw) node.children.push(decodeEntities(raw));
}

/* ─── Finding things ───────────────────────────────────────────────────── */

const norm = (name: string) => name.replace(/^qti-/, "").replace(/-/g, "");

/** True when the node is the element, in QTI 2 ("choiceInteraction") or QTI 3 ("qti-choice-interaction") spelling. */
export const isEl = (node: XNode | string | undefined, name: string): node is XNode =>
  typeof node === "object" && norm(node.name) === name.toLowerCase();

export const elements = (node: XNode): XNode[] => node.children.filter((c): c is XNode => typeof c === "object");

/** Direct children with the name. */
export const kids = (node: XNode, name: string): XNode[] => elements(node).filter((c) => isEl(c, name));
export const kid = (node: XNode, name: string): XNode | undefined => kids(node, name)[0];

/** Every descendant with the name, in document order. */
export function findAll(node: XNode, name: string, out: XNode[] = []): XNode[] {
  for (const c of elements(node)) {
    if (isEl(c, name)) out.push(c);
    findAll(c, name, out);
  }
  return out;
}
export const find = (node: XNode, name: string): XNode | undefined => findAll(node, name)[0];

/** All the text inside, joined. */
export function textOf(node: XNode | string): string {
  return typeof node === "string" ? node : node.children.map(textOf).join("");
}

/** The first element of the document. */
export const docRoot = (doc: XNode): XNode | undefined => elements(doc)[0];

export const attr = (node: XNode, name: string): string | undefined => node.attrs[name.toLowerCase()];
