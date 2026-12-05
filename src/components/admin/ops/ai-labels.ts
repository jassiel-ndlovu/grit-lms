/**
 * AI usage in words (contracts/admin.md 8.11a). Pure
 * (scripts/check-admin-ui.ts).
 */

import type { FilterSpec } from "../url-state";

export const AI_GROUPS = { workspace: "Workspace", feature: "Feature", model: "Model", day: "Day" } as const;

export const AI_FILTERS = {
  groupBy: { kind: "enum", values: ["feature", "model", "day"] },
  from: { kind: "date" },
  to: { kind: "date" },
  workspaceId: { kind: "id" },
} satisfies Record<string, FilterSpec>;

/** Micro-USD as dollars: 1_234_567 → "$1.23"; under a cent → "<$0.01". */
export function usd(micro: number): string {
  if (micro > 0 && micro < 10_000) return "<$0.01";
  return `$${(micro / 1_000_000).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A feature key in words: "ai-assist:lesson_plan" → "AI help: lesson plan". */
export function aiFeatureLabel(key: string): string {
  if (key === "ai-marking") return "AI marking";
  const m = /^ai-assist:(.+)$/.exec(key);
  if (m) return `AI help: ${m[1].replace(/[_-]/g, " ")}`;
  return key;
}

/** Big counts short: 1234567 → "1.2M". */
export function compactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}k`;
  return n.toLocaleString("en-ZA");
}

/** A rand-per-dollar rate the way rand is written elsewhere: 18.5 → "R18,50". */
export function zarRate(rate: number): string {
  return `R${rate.toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
}
