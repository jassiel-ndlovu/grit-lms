/**
 * Admin list filters live in the URL, so a filtered view can be shared,
 * bookmarked and reloaded. These helpers read them from Next's
 * `searchParams` and build links that change one filter and keep the rest.
 * Pure (scripts/check-admin-ui.ts).
 */

export type RawParams = Record<string, string | string[] | undefined>;

export type FilterSpec =
  | { kind: "text"; max?: number }
  | { kind: "enum"; values: readonly string[] }
  | { kind: "date" }
  | { kind: "id" };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Each filter's clean value, or undefined when missing or invalid. */
export function readFilters<K extends string>(raw: RawParams, spec: Record<K, FilterSpec>): Record<K, string | undefined> {
  const out = {} as Record<K, string | undefined>;
  for (const key of Object.keys(spec) as K[]) {
    const s = spec[key];
    const v = first(raw[key])?.trim();
    let ok: string | undefined;
    if (v) {
      if (s.kind === "text") ok = v.slice(0, s.max ?? 120);
      else if (s.kind === "enum") ok = s.values.includes(v) ? v : undefined;
      else if (s.kind === "date") ok = DATE.test(v) ? v : undefined;
      else ok = ID.test(v) ? v : undefined;
    }
    out[key] = ok;
  }
  return out;
}

/**
 * `base` with `current` filters, `patch` applied on top (undefined or ""
 * removes a key). Changing any filter drops `cursor`, so the list starts
 * from the top again.
 */
export function withFilters(base: string, current: Record<string, string | undefined>, patch: Record<string, string | undefined> = {}): string {
  const next: Record<string, string | undefined> = { ...current, ...patch };
  const changesFilter = Object.keys(patch).some((k) => k !== "cursor");
  if (changesFilter && !("cursor" in patch)) delete next.cursor;
  const p = new URLSearchParams();
  for (const k of Object.keys(next).sort()) {
    const v = next[k];
    if (v !== undefined && v !== "") p.set(k, v);
  }
  const s = p.toString();
  return s ? `${base}?${s}` : base;
}

/** True when any filter other than the cursor is set. */
export function hasFilters(current: Record<string, string | undefined>): boolean {
  return Object.entries(current).some(([k, v]) => k !== "cursor" && v !== undefined && v !== "");
}
