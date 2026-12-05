/**
 * Small server-safe pieces the money screens share: amounts, status chips,
 * links to a workspace or an account, and the empty-list note.
 */

import Link from "next/link";

import { StatusChip } from "@/components/shell/status-chip";
import { formatRand } from "@/features/courses/lib/billing-ui";
import { formatDate, formatDateTime, type DateContext } from "@/lib/datetime";

import { adminRoutes } from "../routes";
import { withFilters } from "../url-state";
import { statusOf } from "./money-labels";

export function Rand({ cents, dash = false }: { cents: number | null | undefined; dash?: boolean }) {
  if (cents == null || (dash && cents === 0)) return <span className="text-muted-foreground">—</span>;
  return <span className="tabular-nums whitespace-nowrap">{formatRand(cents)}</span>;
}

export function Chip({ table, value }: { table: Parameters<typeof statusOf>[0]; value: string }) {
  const s = statusOf(table, value);
  return <StatusChip tone={s.tone}>{s.label}</StatusChip>;
}

export function WsLink({ ws, tab }: { ws: { id: string; name: string } | null | undefined; tab?: "billing" | "payouts" }) {
  if (!ws) return <span className="text-muted-foreground">—</span>;
  return (
    <Link className="hover:underline" href={adminRoutes.workspace(ws.id, tab)}>
      {ws.name || ws.id}
    </Link>
  );
}

export function PersonLink({ person, tab = "money" }: { person: { id: string; name: string } | null | undefined; tab?: "money" | "profile" }) {
  if (!person) return <span className="text-muted-foreground">—</span>;
  return (
    <Link className="hover:underline" href={adminRoutes.account(person.id, tab)}>
      {person.name || <span className="font-mono text-xs">{person.id}</span>}
    </Link>
  );
}

export function EmptyNote({ children }: { children: React.ReactNode }) {
  return <p className="text-muted-foreground border-border rounded-md border border-dashed p-6 text-center text-sm">{children}</p>;
}

/** A date (or date and time) in the viewer's zone, or a dash. */
export function Day({ iso, ctx, time = false }: { iso: string | null | undefined; ctx: DateContext; time?: boolean }) {
  if (!iso) return <span className="text-muted-foreground">—</span>;
  return <span className="text-xs whitespace-nowrap tabular-nums">{time ? formatDateTime(iso, ctx) : formatDate(iso, ctx)}</span>;
}

/**
 * The id filters a list was opened with (from a link elsewhere in the
 * console), each removable. Nothing when none is set.
 */
export function IdFilterChips({ base, f, keys, lead }: { base: string; f: Record<string, string | undefined>; keys: readonly string[]; lead: string }) {
  if (!keys.some((k) => f[k])) return null;
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      {lead}
      {keys.map((k) =>
        f[k] ? (
          <Link key={k} href={withFilters(base, f, { [k]: "" })} className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs hover:line-through" title="Remove this filter">
            {k}={f[k]} ✕
          </Link>
        ) : null,
      )}
    </p>
  );
}
