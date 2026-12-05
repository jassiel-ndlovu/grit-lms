/**
 * MiniTable: a small dense table inside a record's tab (memberships,
 * sessions, invoices). Server-safe. Lists that need filters, bulk select or
 * paging use AdminTable instead.
 */

import * as React from "react";

import { cn } from "@/lib/utils";

export function MiniTable({
  label,
  headers,
  rows,
  empty,
  align = [],
}: {
  label: string;
  headers: string[];
  rows: { key: string; cells: React.ReactNode[]; muted?: boolean }[];
  empty: string;
  /** Per column; "right" for amounts. */
  align?: ("right" | undefined)[];
}) {
  if (rows.length === 0) return <p className="text-muted-foreground border-border rounded-md border border-dashed px-3 py-4 text-sm">{empty}</p>;
  return (
    <div className="border-border overflow-x-auto rounded-md border">
      <table className="w-full text-sm" aria-label={label}>
        <thead className="bg-muted/50 text-muted-foreground text-left text-xs">
          <tr>
            {headers.map((h, i) => (
              <th key={h} scope="col" className={cn("px-2 py-1.5 font-medium whitespace-nowrap", align[i] === "right" && "text-right")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {rows.map((r) => (
            <tr key={r.key} className={cn(r.muted && "text-muted-foreground")}>
              {r.cells.map((c, i) => (
                <td key={i} className={cn("px-2 py-1.5 align-middle", align[i] === "right" && "text-right tabular-nums")}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
