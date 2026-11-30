/**
 * Diagrams drawn by AI for a lesson (contracts/viewer.md, Draft 1.28; Pro).
 * Pure. A's action returns a cleaned SVG; the editor uploads it as an .svg
 * file and inserts it as an image with the AI's alt text, which the tutor
 * can change first.
 */

import { plainMaths } from "@/features/courses/lib/ai-text";

export const DIAGRAM_MIN = 10;
export const DIAGRAM_MAX = 2000;
export const ALT_MAX = 500;
/** An SVG has no size of its own, so it would fill the page; this is the AI's 600 by 400 at a reading size. */
export const DIAGRAM_WIDTH = "480px";

/** Why a description can't be sent, or null when it can. */
export function diagramProblem(description: string): string | null {
  const d = description.trim();
  if (d.length < DIAGRAM_MIN) return "Describe the diagram in a sentence or two.";
  if (d.length > DIAGRAM_MAX) return `Keep the description under ${DIAGRAM_MAX} characters.`;
  return null;
}

/** "Right-angled triangle" becomes "right-angled-triangle.svg". */
export function diagramFileName(title: string): string {
  const slug = plainMaths(title)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return `${slug || "diagram"}.svg`;
}

/** Alt text as it goes in the lesson: plain, one line, and short enough for a screen reader. */
export function diagramAlt(alt: string, title: string): string {
  const text = plainMaths(alt).replace(/\s+/g, " ").trim() || plainMaths(title).trim() || "Diagram";
  // A trailing "[50%]" would be read as a width (src/lib/content/image.ts).
  const safe = text.replace(/\s*\[(\d+(?:%|px)?)\]\s*$/, " ($1)");
  return safe.length > ALT_MAX ? `${safe.slice(0, ALT_MAX - 1)}…` : safe;
}

/**
 * The SVG with a white page behind it. The AI draws dark on a clear
 * background, which would vanish on a dark theme.
 */
export function withBackground(svg: string): string {
  return svg.replace(/<svg\b[^>]*>/i, (open) => `${open}<rect x="-50%" y="-50%" width="200%" height="200%" fill="#ffffff"/>`);
}

/** The SVG as an image source for the preview: an <img> never runs anything inside it. */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
