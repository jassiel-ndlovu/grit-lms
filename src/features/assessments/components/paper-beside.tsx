"use client";

/**
 * A past paper beside its answers (contracts/past-papers.md). From 1024 px
 * the paper sits on the left and stays in view while the answers scroll.
 * Below that, "Paper" and "Answers" tabs: both stay mounted, so switching
 * never loses an answer. Phones often can't show a PDF inside the page, so
 * each file also opens in a new tab.
 */

import * as React from "react";
import { ExternalLink, FileText } from "lucide-react";

import { cn } from "@/lib/utils";

import type { PaperFile } from "../lib/answer-sheet";

export function PaperViewer({ files, className }: { files: PaperFile[]; className?: string }) {
  const [at, setAt] = React.useState(0);
  const file = files[Math.min(at, files.length - 1)];
  if (!file) return null;
  return (
    <div className={cn("border-border bg-card flex min-h-0 flex-col overflow-hidden rounded-lg border", className)}>
      <div className="border-border flex flex-wrap items-center gap-1 border-b p-1.5">
        {files.length > 1 ? (
          <div role="tablist" aria-label="Files" className="flex min-w-0 flex-1 flex-wrap gap-1">
            {files.map((f, i) => (
              <button
                key={f.url}
                type="button"
                role="tab"
                aria-selected={i === at}
                onClick={() => setAt(i)}
                className={cn(
                  "max-w-48 truncate rounded px-2 py-1 text-xs transition-colors",
                  i === at ? "bg-accent text-foreground font-medium" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-foreground flex min-w-0 flex-1 items-center gap-1.5 px-1 text-xs font-medium">
            <FileText className="size-3.5 shrink-0" /> <span className="truncate">{file.label}</span>
          </p>
        )}
        <a
          href={file.url}
          target="_blank"
          rel="noreferrer"
          className="text-muted-foreground hover:text-foreground inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs"
        >
          Open in a new tab <ExternalLink className="size-3" />
        </a>
      </div>
      <iframe key={file.url} title={file.label} src={`${file.url}#view=FitH`} className="min-h-0 w-full flex-1 bg-white" />
    </div>
  );
}

const STICKY = {
  // The test runner: under the thin runner strip.
  runner:
    "lg:sticky lg:top-[calc(var(--shell-top)+var(--header-runner)+12px)] lg:h-[calc(100dvh-var(--shell-top)-var(--header-runner)-24px)]",
  // Marking and the tutor's preview: under the primary and secondary headers.
  headers:
    "lg:sticky lg:top-[calc(var(--shell-top)+var(--header-primary)+var(--header-secondary)+12px)] lg:h-[calc(100dvh-var(--shell-top)-var(--header-primary)-var(--header-secondary)-24px)]",
} as const;

export function PaperBeside({
  files,
  under = "runner",
  answersLabel = "Answers",
  children,
}: {
  files: PaperFile[];
  under?: keyof typeof STICKY;
  answersLabel?: string;
  children: React.ReactNode;
}) {
  const [tab, setTab] = React.useState<"paper" | "answers">("paper");
  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start lg:gap-6">
      <div role="tablist" aria-label="Paper or answers" className="bg-muted mb-3 grid grid-cols-2 gap-1 rounded-md p-1 lg:hidden">
        {(["paper", "answers"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cn("rounded py-1.5 text-sm", tab === t ? "bg-card text-foreground font-medium shadow-sm" : "text-muted-foreground")}
          >
            {t === "paper" ? "Paper" : answersLabel}
          </button>
        ))}
      </div>
      <PaperViewer
        files={files}
        className={cn(
          "h-[75dvh] lg:flex",
          STICKY[under],
          tab === "paper" ? "flex" : "hidden",
        )}
      />
      <div className={cn("min-w-0 lg:block", tab === "answers" ? "block" : "hidden")}>{children}</div>
    </div>
  );
}
