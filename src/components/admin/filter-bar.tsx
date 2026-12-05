"use client";

/**
 * FilterBar: an admin list's filters, kept in the URL. Selects apply at
 * once; the search box applies on Enter. "/" focuses the search box.
 * "Clear filters" shows when any filter is set.
 */

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";

export const FILTER_SELECT =
  "border-input bg-background h-8 rounded-md border px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

export interface FilterSelect {
  key: string;
  label: string;
  options: { value: string; label: string }[];
  /** What no choice means on this page; "All" unless the page has a default. */
  emptyLabel?: string;
}

export interface FilterDate {
  key: string;
  label: string;
}

export function FilterBar({
  searchKey = "q",
  searchLabel,
  selects = [],
  dates = [],
}: {
  searchKey?: string | null;
  /** e.g. "Name, email, username or id". */
  searchLabel?: string;
  selects?: FilterSelect[];
  dates?: FilterDate[];
}) {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const params = useSearchParams();
  const box = React.useRef<HTMLInputElement>(null);
  const [q, setQ] = React.useState(searchKey ? params?.get(searchKey) ?? "" : "");

  React.useEffect(() => {
    if (searchKey) setQ(params?.get(searchKey) ?? "");
  }, [params, searchKey]);

  React.useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || !box.current) return;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      box.current.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function go(patch: Record<string, string>) {
    const p = new URLSearchParams(params?.toString() ?? "");
    p.delete("cursor");
    for (const [k, v] of Object.entries(patch)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    const s = p.toString();
    router.push(s ? `${pathname}?${s}` : pathname);
  }

  const keys = [...(searchKey ? [searchKey] : []), ...selects.map((s) => s.key), ...dates.map((d) => d.key)];
  const any = keys.some((k) => params?.get(k));

  return (
    <form
      role="search"
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (searchKey) go({ [searchKey]: q.trim() });
      }}
    >
      {searchKey ? (
        <label className="relative min-w-56 flex-1">
          <span className="sr-only">{searchLabel ?? "Search"}</span>
          <Search aria-hidden className="text-muted-foreground absolute top-2 left-2 size-4" />
          <Input
            ref={box}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={searchLabel ?? "Search"}
            className="h-8 pr-8 pl-8"
          />
          <Kbd className="absolute top-1.5 right-2 hidden md:inline-flex">/</Kbd>
        </label>
      ) : null}
      {selects.map((s) => (
        <label key={s.key} className="flex flex-col gap-0.5 text-xs">
          <span className="text-muted-foreground">{s.label}</span>
          <select className={FILTER_SELECT} value={params?.get(s.key) ?? ""} onChange={(e) => go({ [s.key]: e.target.value })}>
            <option value="">{s.emptyLabel ?? "All"}</option>
            {s.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      {dates.map((d) => (
        <label key={d.key} className="flex flex-col gap-0.5 text-xs">
          <span className="text-muted-foreground">{d.label}</span>
          <Input type="date" className="h-8 w-auto" value={params?.get(d.key) ?? ""} onChange={(e) => go({ [d.key]: e.target.value })} />
        </label>
      ))}
      {any ? (
        <Button type="button" variant="ghost" size="sm" onClick={() => router.push(pathname)}>
          <X aria-hidden className="size-4" /> Clear filters
        </Button>
      ) : null}
    </form>
  );
}
