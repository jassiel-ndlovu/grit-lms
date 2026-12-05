"use client";

/**
 * AdminTable: the dense table every admin list uses.
 *
 * - The page (a Server Component) passes each row's cells already rendered,
 *   plus plain values for CSV, so no functions cross to the client.
 * - Bulk select: a checkbox per row and one in the header; `bulk` renders
 *   the toolbar for the selected ids.
 * - Keyboard: j / k (or ↓ / ↑) move between rows, Enter or o opens the row,
 *   x selects it. Shown under the table.
 * - "Download CSV" exports the rows on this page (the filters in the URL
 *   decide which rows those are); with `exportHref`, "All matching as CSV"
 *   downloads every row from A's export route (contracts/admin.md 1).
 */

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

import { csvFileName, toCsv } from "./csv";

export type CsvValue = string | number | boolean | null;

export interface AdminColumn {
  header: string;
  /** Hidden below this width; ids and secondary columns. */
  hideBelow?: "sm" | "md" | "lg";
  className?: string;
  align?: "right";
}

export interface AdminRow {
  id: string;
  href?: string;
  cells: React.ReactNode[];
  /** One value per CSV column (csvHeaders), in order. */
  csv: CsvValue[];
  tone?: "muted" | "danger";
}

const HIDE: Record<NonNullable<AdminColumn["hideBelow"]>, string> = {
  sm: "hidden sm:table-cell",
  md: "hidden md:table-cell",
  lg: "hidden lg:table-cell",
};

export function AdminTable({
  label,
  columns,
  rows,
  csvHeaders,
  csvName,
  bulk,
  empty,
  olderHref,
  newestHref,
  total,
  exportHref,
}: {
  /** What the rows are, for screen readers and the CSV name: "Accounts". */
  label: string;
  columns: AdminColumn[];
  rows: AdminRow[];
  csvHeaders: string[];
  csvName?: string;
  /** Rendered above the table when anything is selected. */
  bulk?: (selected: string[], clear: () => void) => React.ReactNode;
  empty: React.ReactNode;
  olderHref?: string | null;
  newestHref?: string | null;
  total?: number | null;
  /** A's CSV route with this list's filters: every matching row, not just this page. */
  exportHref?: string | null;
}) {
  const router = useRouter();
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [cursor, setCursor] = React.useState(-1);
  const body = React.useRef<HTMLTableSectionElement>(null);
  const selectable = Boolean(bulk);

  // A new page of rows starts with nothing selected.
  const ids = rows.map((r) => r.id).join(",");
  React.useEffect(() => {
    setSelected(new Set());
    setCursor(-1);
  }, [ids]);

  const toggle = React.useCallback((id: string) => {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }, []);
  const all = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const some = !all && rows.some((r) => selected.has(r.id));

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector("[role=dialog]")) return;
      if (rows.length === 0) return;
      const move = (to: number) => {
        e.preventDefault();
        const i = Math.max(0, Math.min(rows.length - 1, to));
        setCursor(i);
        body.current?.querySelectorAll<HTMLElement>("tr")[i]?.focus();
      };
      if (e.key === "j" || e.key === "ArrowDown") move(cursor + 1);
      else if (e.key === "k" || e.key === "ArrowUp") move(cursor < 0 ? 0 : cursor - 1);
      else if ((e.key === "Enter" || e.key === "o") && cursor >= 0 && rows[cursor]?.href) {
        e.preventDefault();
        router.push(rows[cursor].href!);
      } else if (e.key === "x" && cursor >= 0 && selectable) {
        e.preventDefault();
        toggle(rows[cursor].id);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, cursor, router, selectable, toggle]);

  function download() {
    const data = rows.map((r) => r.csv);
    const csv = toCsv(data, csvHeaders.map((header, i) => ({ header, value: (row: CsvValue[]) => row[i] })));
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = csvFileName(csvName ?? label);
    a.click();
    URL.revokeObjectURL(url);
  }

  const chosen = rows.filter((r) => selected.has(r.id)).map((r) => r.id);

  return (
    <div className="space-y-2">
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        {selectable && chosen.length > 0 ? (
          <div className="bg-muted flex flex-wrap items-center gap-2 rounded-md px-2 py-1 text-sm" role="toolbar" aria-label="Selected rows">
            <span className="font-medium">{chosen.length} selected</span>
            {bulk!(chosen, () => setSelected(new Set()))}
            <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm" aria-live="polite">
            {rows.length === 0 ? "No rows" : `${rows.length} shown${total != null ? ` of ${total.toLocaleString("en-ZA")}` : olderHref ? ", more on the next page" : ""}`}
          </p>
        )}
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={download} disabled={rows.length === 0}>
            <Download aria-hidden className="size-4" />
            {exportHref ? "This page as CSV" : "Download CSV"}
          </Button>
          {exportHref ? (
            <Button asChild variant="outline" size="sm">
              {/* A full download, so no client routing. Up to 50,000 rows; logged as an export. */}
              <a href={exportHref} download>
                <Download aria-hidden className="size-4" />
                All matching as CSV
              </a>
            </Button>
          ) : null}
        </div>
      </div>

      {rows.length === 0 ? (
        empty
      ) : (
        <div className="border-border overflow-x-auto rounded-md border">
          <table className="w-full text-sm" aria-label={label}>
            <thead className="bg-muted/50 text-muted-foreground text-left text-xs">
              <tr>
                {selectable ? (
                  <th scope="col" className="w-8 px-2 py-2">
                    <Checkbox
                      aria-label={all ? "Clear selection" : "Select every row on this page"}
                      checked={all ? true : some ? "indeterminate" : false}
                      onCheckedChange={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.id)))}
                    />
                  </th>
                ) : null}
                {columns.map((c) => (
                  <th key={c.header} scope="col" className={cn("px-2 py-2 font-medium whitespace-nowrap", c.hideBelow && HIDE[c.hideBelow], c.align === "right" && "text-right", c.className)}>
                    {c.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody ref={body} className="divide-border divide-y">
              {rows.map((r, i) => (
                <tr
                  key={r.id}
                  tabIndex={-1}
                  onFocus={() => setCursor(i)}
                  data-selected={selected.has(r.id) || undefined}
                  className={cn(
                    "hover:bg-muted/40 focus-visible:bg-muted/60 data-[selected]:bg-primary/5 outline-none",
                    i === cursor && "ring-ring ring-1 ring-inset",
                    r.tone === "muted" && "text-muted-foreground",
                    r.tone === "danger" && "bg-destructive/5",
                  )}
                >
                  {selectable ? (
                    <td className="px-2 py-1.5">
                      <Checkbox aria-label={`Select row ${i + 1}`} checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} />
                    </td>
                  ) : null}
                  {r.cells.map((cell, j) => {
                    const c = columns[j];
                    return (
                      <td key={j} className={cn("px-2 py-1.5 align-middle", c?.hideBelow && HIDE[c.hideBelow], c?.align === "right" && "text-right tabular-nums", c?.className)}>
                        {cell}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <p className="text-muted-foreground hidden text-xs md:block">
          <Kbd>j</Kbd> <Kbd>k</Kbd> move · <Kbd>Enter</Kbd> open{selectable ? <> · <Kbd>x</Kbd> select</> : null} · <Kbd>Ctrl</Kbd> <Kbd>K</Kbd> search
        </p>
        <div className="ml-auto flex gap-2">
          {newestHref ? (
            <Button asChild variant="outline" size="sm">
              <Link href={newestHref}>
                <ChevronLeft aria-hidden className="size-4" /> First page
              </Link>
            </Button>
          ) : null}
          {olderHref ? (
            <Button asChild variant="outline" size="sm">
              <Link href={olderHref}>
                Next page <ChevronRight aria-hidden className="size-4" />
              </Link>
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
