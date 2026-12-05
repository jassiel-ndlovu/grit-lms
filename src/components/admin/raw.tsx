"use client";

/**
 * Raw data for Nexa staff: a copyable id chip, and a collapsible JSON pane
 * for a record as the database holds it (A strips secrets first).
 */

import * as React from "react";
import { Check, ChevronRight, Copy } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Copied ${what}`);
    return true;
  } catch {
    toast.error("Your browser blocked copying. Select the text and copy it instead.");
    return false;
  }
}

export function CopyId({ id, label = "id", className }: { id: string; label?: string; className?: string }) {
  const [done, setDone] = React.useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copy(id, label)) {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        }
      }}
      title={`Copy ${label}`}
      className={cn(
        "text-muted-foreground hover:text-foreground inline-flex max-w-full items-center gap-1 rounded font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      <span className="truncate">{id}</span>
      {done ? <Check aria-hidden className="size-3 shrink-0" /> : <Copy aria-hidden className="size-3 shrink-0" />}
    </button>
  );
}

export function JsonPane({ value, title = "Raw record", defaultOpen = false }: { value: unknown; title?: string; defaultOpen?: boolean }) {
  const text = React.useMemo(() => JSON.stringify(value, null, 2) ?? "null", [value]);
  return (
    <details open={defaultOpen} className="group border-border rounded-md border">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-medium select-none">
        <ChevronRight aria-hidden className="size-4 transition-transform group-open:rotate-90" />
        {title}
        <span className="text-muted-foreground font-normal">JSON</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto h-7"
          onClick={(e) => {
            e.preventDefault();
            void copy(text, "JSON");
          }}
        >
          <Copy aria-hidden className="size-3.5" /> Copy
        </Button>
      </summary>
      <pre className="bg-muted/40 max-h-[28rem] overflow-auto border-t px-3 py-2 font-mono text-xs leading-relaxed">{text}</pre>
    </details>
  );
}
