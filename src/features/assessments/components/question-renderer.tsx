"use client";

/**
 * QuestionRenderer — switch-on-type renderer for a single TestQuestion.
 *
 * The runner owns answer state and passes (value, onChange) here. We keep the
 * renderer dumb on purpose: every concrete input is an Inkwell-styled
 * primitive, no per-question side-effects, no fetches.
 *
 * Answer shapes vary by type, so `value` is unknown here and the runner
 * uses the matching schema entry to coerce.
 *
 * Choice order is shuffled per attempt (`shuffleSeed`, see lib/shuffle.ts):
 * multiple choice, multi-select, both matching columns and the starting
 * order of a reorder question. Answers are stored by text, so the order a
 * student saw never affects marking.
 */

import * as React from "react";
import { FileText, Loader2, Sigma, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { uploadFile } from "@/lib/blob/client";
import { BlobKind, testAnswerPath } from "@/lib/blob/paths";
import { toFileAnswers, type TestFileAnswer } from "../lib/file-answers";
import { choiceSeed, seededShuffle, shuffleAwayFromOriginal } from "../lib/shuffle";
import { cn } from "@/lib/utils";
import LessonMarkdown from "@/app/components/markdown";
import { AnswerText, MathsAnswerText } from "@/components/content/answer-text";
import { MathField } from "@/components/editor/math-field";
import { hasAnswerMaths, inlineMaths } from "@/lib/content/answer-maths";

type QuestionType =
  | "MULTIPLE_CHOICE"
  | "TRUE_FALSE"
  | "SHORT_ANSWER"
  | "ESSAY"
  | "FILE_UPLOAD"
  | "MULTI_SELECT"
  | "CODE"
  | "MATCHING"
  | "REORDER"
  | "FILL_IN_THE_BLANK"
  | "NUMERIC"
  | "MATH_EXPRESSION"
  | "NONE"; // Context-only, for grouping sub-questions.

export interface RendererQuestion {
  id: string;
  question: string;
  type: QuestionType;
  points: number;
  options: string[];
  language: string | null;
  matchPairs: unknown;
  reorderItems: string[];
  blankCount: number | null;
}

export interface QuestionRendererProps {
  question: RendererQuestion;
  /** The current answer for this question (any shape; type-specific). */
  value: unknown;
  onChange: (next: unknown) => void;
  /** Lock inputs while submitting / past expiry. */
  disabled?: boolean;
  /** Test id used to scope file-upload paths. */
  testId: string;
  /**
   * Per-attempt seed for choice shuffling (the TestSubmission id). Omit to
   * show choices in authored order.
   */
  shuffleSeed?: string;
}

/** Choices in this attempt's order; authored order when there's no seed. */
function useShuffled<T>(items: readonly T[], seed: string | undefined, questionId: string, salt = ""): T[] {
  const key = JSON.stringify(items);
  return React.useMemo(
    () => (seed ? seededShuffle(items, choiceSeed(seed, questionId) + salt) : items.slice()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, seed, questionId, salt],
  );
}

export function QuestionRenderer(props: QuestionRendererProps) {
  switch (props.question.type) {
    case "MULTIPLE_CHOICE":
      return <MultipleChoice {...props} />;
    case "TRUE_FALSE":
      return <TrueFalse {...props} />;
    case "SHORT_ANSWER":
      return <ShortAnswer {...props} />;
    case "NUMERIC":
      return <Numeric {...props} />;
    case "MATH_EXPRESSION":
      return <MathsAnswer {...props} />;
    case "ESSAY":
    case "CODE":
      return <LongText {...props} />;
    case "MULTI_SELECT":
      return <MultiSelect {...props} />;
    case "FILL_IN_THE_BLANK":
      return <FillInTheBlank {...props} />;
    case "REORDER":
      return <Reorder {...props} />;
    case "MATCHING":
      return <Matching {...props} />;
    case "FILE_UPLOAD":
      return <FileUpload {...props} />;
    default:
      return (
        <p className="text-muted-foreground italic text-sm">
          This kind of question can&apos;t be shown here. Ask your tutor about it.
        </p>
      );
  }
}


/* ─── MULTIPLE_CHOICE ─────────────────────────────────────────────────── */

function MultipleChoice({ question, value, onChange, disabled, shuffleSeed }: QuestionRendererProps) {
  const selected = typeof value === "string" ? value : "";
  const options = useShuffled(question.options, shuffleSeed, question.id);
  return (
    <div className="space-y-2">
      {options.map((opt) => {
        const active = selected === opt;
        return (
          <button
            key={opt}
            type="button"
            disabled={disabled}
            onClick={() => onChange(opt)}
            className={cn(
              "flex w-full items-center gap-3 rounded-md border px-4 py-3 text-left text-sm transition-colors",
              active
                ? "border-brand-terracotta bg-brand-terracotta/8 text-foreground"
                : "border-border hover:border-brand-terracotta/40 bg-card",
              disabled && "opacity-60",
            )}
          >
            <span
              className={cn(
                "flex size-4 items-center justify-center rounded-full border shrink-0",
                active
                  ? "border-brand-terracotta bg-brand-terracotta"
                  : "border-muted-foreground/40",
              )}
            >
              {active && <span className="size-1.5 rounded-full bg-primary-foreground" />}
            </span>
            <span className="min-w-0 flex-1">
              <LessonMarkdown content={opt} className="prose-sm" />
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ─── TRUE_FALSE ──────────────────────────────────────────────────────── */

function TrueFalse({ value, onChange, disabled }: QuestionRendererProps) {
  const sel = typeof value === "string" ? value : "";
  return (
    <div className="grid grid-cols-2 gap-3">
      {["true", "false"].map((opt) => {
        const active = sel === opt;
        return (
          <button
            key={opt}
            type="button"
            disabled={disabled}
            onClick={() => onChange(opt)}
            className={cn(
              "rounded-md border px-4 py-3 text-sm font-medium capitalize transition-colors",
              active
                ? "border-brand-terracotta bg-brand-terracotta/8 text-foreground"
                : "border-border hover:border-brand-terracotta/40 bg-card",
              disabled && "opacity-60",
            )}
          >
            {opt}
          </button>
        );
      })}
    </div>
  );
}

/* ─── SHORT_ANSWER ────────────────────────────────────────────────────── */

function ShortAnswer({ value, onChange, disabled }: QuestionRendererProps) {
  const text = typeof value === "string" ? value : "";
  const ref = React.useRef<HTMLInputElement>(null);
  return (
    <WithMaths text={text} onChange={onChange} disabled={disabled} fieldRef={ref}>
      <Input
        ref={ref}
        type="text"
        aria-label="Your answer"
        value={text}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        placeholder="Your answer..."
      />
    </WithMaths>
  );
}

/* ─── NUMERIC ─────────────────────────────────────────────────────────── */

function Numeric({ value, onChange, disabled }: QuestionRendererProps) {
  // We store the answer as a STRING now so students can type decimals /
  // commas / negatives without the browser number-widget stealing keystrokes
  // or dropping the trailing dot on values like "3.". The grader-side
  // comparison already tolerates numeric strings.
  return (
    <Input
      type="text"
      aria-label="Your answer"
      inputMode="decimal"
      pattern="[\-+]?[0-9]*[.,]?[0-9]+"
      value={typeof value === "string" ? value : typeof value === "number" ? String(value) : ""}
      onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)}
      disabled={disabled}
      placeholder="0"
    />
  );
}

/* ─── MATH_EXPRESSION ─────────────────────────────────────────────────── */

function MathsAnswer({ value, onChange, disabled }: QuestionRendererProps) {
  const tex = typeof value === "string" ? value : "";
  if (disabled) {
    return (
      <div className="border-input bg-muted/30 rounded-md border px-3 py-2">
        <MathsAnswerText tex={tex} />
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <MathField label="Your answer" value={tex} onChange={(v) => onChange(v.trim() === "" ? null : v)} />
      <p className="text-muted-foreground text-xs">
        Type maths as it looks: / makes a fraction, ^ a power. On a phone or tablet the maths keyboard opens.
      </p>
    </div>
  );
}

/* ─── ESSAY / CODE (long text) ───────────────────────────────────────── */

function LongText({ question, value, onChange, disabled }: QuestionRendererProps) {
  const isCode = question.type === "CODE";
  if (!isCode) return <EssayInput question={question} value={value} onChange={onChange} disabled={disabled} />;
  return (
    <Textarea
      rows={12}
      value={typeof value === "string" ? value : ""}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      placeholder="// Write your code here"
      className="font-mono text-sm"
    />
  );
}

/** An essay box with "Insert maths" (B design 01, phase 1). */
function EssayInput({ value, onChange, disabled }: Pick<QuestionRendererProps, "question" | "value" | "onChange" | "disabled">) {
  const text = typeof value === "string" ? value : "";
  const ref = React.useRef<HTMLTextAreaElement>(null);
  return (
    <WithMaths text={text} onChange={onChange} disabled={disabled} fieldRef={ref}>
      <Textarea
        ref={ref}
        rows={8}
        value={text}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        placeholder="Write your answer..."
      />
    </WithMaths>
  );
}

/**
 * "Insert maths" under a typed answer (essays and short answers): the
 * maths field from the lesson editor, inserted at the cursor as `$…$`.
 * When the answer holds maths, a preview shows it typeset, as the tutor
 * will see it. Short answers are still compared exactly with the key.
 */
function WithMaths({
  text,
  onChange,
  disabled,
  fieldRef,
  children,
}: {
  text: string;
  onChange: (next: unknown) => void;
  disabled?: boolean;
  fieldRef: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  children: React.ReactNode;
}) {
  const caret = React.useRef<{ start: number; end: number } | null>(null);
  const [open, setOpen] = React.useState(false);
  const [tex, setTex] = React.useState("");
  const showPreview = React.useMemo(() => hasAnswerMaths(text), [text]);

  function openMaths() {
    const el = fieldRef.current;
    caret.current = el ? { start: el.selectionStart ?? text.length, end: el.selectionEnd ?? text.length } : null;
    setTex("");
    setOpen(true);
  }

  function insert() {
    const body = tex.trim();
    setOpen(false);
    if (!body) return;
    const at = caret.current ?? { start: text.length, end: text.length };
    const before = text.slice(0, at.start);
    const after = text.slice(at.end);
    const pad = before && !/\s$/.test(before) ? " " : "";
    const snippet = `${pad}${inlineMaths(body)}`;
    onChange(before + snippet + after);
    const pos = before.length + snippet.length;
    // After the maths field has gone (MathLive finishes its own Enter
    // handling first), put the cursor back just after the formula.
    window.setTimeout(() => {
      fieldRef.current?.focus();
      fieldRef.current?.setSelectionRange(pos, pos);
    }, 120);
  }

  return (
    <div className="space-y-2">
      {children}
      {!disabled ? (
        open ? (
          <div className="border-border space-y-2 rounded-md border p-3">
            <MathField label="Maths to insert" value={tex} onChange={setTex} onDone={insert} autoFocus />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="button" size="sm" onClick={insert} disabled={!tex.trim()}>
                Insert
              </Button>
            </div>
          </div>
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={openMaths}>
            <Sigma aria-hidden className="size-4" />
            Insert maths
          </Button>
        )
      ) : null}
      {showPreview ? (
        <div className="bg-muted/40 border-border rounded-md border p-3 text-sm">
          <p className="text-muted-foreground mb-1 text-xs font-medium">Preview</p>
          <AnswerText text={text} className="text-foreground" />
        </div>
      ) : null}
    </div>
  );
}

/* ─── MULTI_SELECT ───────────────────────────────────────────────────── */

function MultiSelect({ question, value, onChange, disabled, shuffleSeed }: QuestionRendererProps) {
  const selected = Array.isArray(value) ? (value as string[]) : [];
  const options = useShuffled(question.options, shuffleSeed, question.id);
  function toggle(opt: string) {
    if (selected.includes(opt)) {
      onChange(selected.filter((s) => s !== opt));
    } else {
      onChange([...selected, opt]);
    }
  }
  return (
    <div className="space-y-2">
      {options.map((opt) => {
        const active = selected.includes(opt);
        return (
          <button
            key={opt}
            type="button"
            disabled={disabled}
            onClick={() => toggle(opt)}
            className={cn(
              "flex w-full items-center gap-3 rounded-md border px-4 py-3 text-left text-sm transition-colors",
              active
                ? "border-brand-terracotta bg-brand-terracotta/8 text-foreground"
                : "border-border hover:border-brand-terracotta/40 bg-card",
              disabled && "opacity-60",
            )}
          >
            <span
              className={cn(
                "flex size-4 items-center justify-center rounded-sm border shrink-0",
                active
                  ? "border-brand-terracotta bg-brand-terracotta"
                  : "border-muted-foreground/40",
              )}
            >
              {active && (
                <svg className="size-3 text-primary-foreground" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </span>
            <span className="min-w-0 flex-1">
              <LessonMarkdown content={opt} className="prose-sm" />
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ─── FILL_IN_THE_BLANK ──────────────────────────────────────────────── */

function FillInTheBlank({ question, value, onChange, disabled }: QuestionRendererProps) {
  const blanks = question.blankCount ?? 1;
  const arr = Array.isArray(value) ? (value as string[]) : Array(blanks).fill("");
  function update(i: number, next: string) {
    const copy = [...arr];
    copy[i] = next;
    onChange(copy);
  }
  return (
    <div className="space-y-2">
      {Array.from({ length: blanks }).map((_, i) => (
        <Input
          key={i}
          type="text"
          value={arr[i] ?? ""}
          onChange={(e) => update(i, e.target.value)}
          disabled={disabled}
          placeholder={`Blank ${i + 1}`}
        />
      ))}
    </div>
  );
}

/* ─── REORDER ────────────────────────────────────────────────────────── */

function Reorder({ question, value, onChange, disabled, shuffleSeed }: QuestionRendererProps) {
  // reorderItems is stored in the CORRECT order, so an unanswered question
  // must start scrambled or it shows the student the answer.
  const start = React.useMemo(
    () =>
      shuffleSeed
        ? shuffleAwayFromOriginal(question.reorderItems, choiceSeed(shuffleSeed, question.id))
        : [...question.reorderItems],
    [question.reorderItems, question.id, shuffleSeed],
  );
  const order = Array.isArray(value) && value.length > 0 ? (value as string[]) : start;

  // Stable keys (item text plus which copy of it), so a moved row keeps its
  // DOM node and focus can follow it. Index-based keys remounted every row.
  const keys = React.useMemo(() => {
    const seen = new Map<string, number>();
    return order.map((item) => {
      const n = seen.get(item) ?? 0;
      seen.set(item, n + 1);
      return `${n}:${item}`;
    });
  }, [order]);
  // Button is a plain function component (no forwardRef on React 18), so
  // find the arrows through the list instead of refs.
  const list = React.useRef<HTMLOListElement>(null);
  const arrow = (id: string) =>
    Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button[data-move]") ?? []).find(
      (el) => el.dataset.move === id,
    );
  const [announcement, setAnnouncement] = React.useState("");
  const [focusAfterMove, setFocusAfterMove] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!focusAfterMove) return;
    const [key, dir] = [focusAfterMove.slice(0, -2), focusAfterMove.slice(-2)];
    // Stay on the same arrow; at the end of the list it is disabled, so use the other.
    const same = arrow(`${key}${dir}`);
    const other = arrow(`${key}${dir === ":u" ? ":d" : ":u"}`);
    (same && !same.disabled ? same : other)?.focus();
    setFocusAfterMove(null);
  }, [focusAfterMove, order]);

  function move(idx: number, dir: -1 | 1) {
    const next = [...order];
    const j = idx + dir;
    if (j < 0 || j >= next.length) return;
    [next[idx], next[j]] = [next[j], next[idx]];
    onChange(next);
    setAnnouncement(`Item moved to position ${j + 1} of ${next.length}.`);
    setFocusAfterMove(`${keys[idx]}${dir === -1 ? ":u" : ":d"}`);
  }

  return (
    <>
      <ol ref={list} className="space-y-2">
        {order.map((item, i) => {
          const key = keys[i];
          return (
            <li
              key={key}
              className="flex items-center gap-3 rounded-md border border-border bg-card px-4 py-3 text-sm"
            >
              <span className="text-muted-foreground tabular-nums w-5 text-xs" aria-hidden>{i + 1}</span>
              <span className="min-w-0 flex-1 text-foreground"><LessonMarkdown content={item} className="prose-sm" /></span>
              <div className="flex gap-1">
                <Button
                  data-move={`${key}:u`}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Move item ${i + 1} up`}
                  onClick={() => move(i, -1)}
                  disabled={disabled || i === 0}
                >
                  <span aria-hidden>↑</span>
                </Button>
                <Button
                  data-move={`${key}:d`}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Move item ${i + 1} down`}
                  onClick={() => move(i, 1)}
                  disabled={disabled || i === order.length - 1}
                >
                  <span aria-hidden>↓</span>
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      <p aria-live="polite" className="sr-only">{announcement}</p>
    </>
  );
}

/* ─── MATCHING ───────────────────────────────────────────────────────── */

function Matching({ question, value, onChange, disabled, shuffleSeed }: QuestionRendererProps) {
  const pairs = (question.matchPairs ?? []) as Array<{ left: string; right: string }>;
  // Both columns are shuffled per attempt. The right column is always
  // shuffled (falling back to the question id) so options never line up
  // with their matches, even in an unseeded render.
  const leftItems = useShuffled(pairs.map((p) => p.left), shuffleSeed, question.id, ":left");
  const rightOptions = useShuffled(
    Array.from(new Set(pairs.map((p) => p.right))),
    shuffleSeed ?? question.id,
    question.id,
    ":right",
  );

  const current = Array.isArray(value) ? (value as Array<{ left: string; right: string }>) : [];
  function setRight(left: string, right: string) {
    const filtered = current.filter((p) => p.left !== left);
    onChange([...filtered, { left, right }]);
  }
  function getRight(left: string) {
    return current.find((p) => p.left === left)?.right ?? "";
  }

  return (
    <div className="space-y-2">
      {leftItems.map((left) => (
        <div key={left} className="grid grid-cols-2 items-center gap-3 rounded-md border border-border bg-card p-3">
          <div className="min-w-0 text-sm text-foreground">
            <LessonMarkdown content={left} className="prose-sm" />
          </div>
          <Select
            value={getRight(left)}
            onValueChange={(v) => setRight(left, v)}
            disabled={disabled}
          >
            <SelectTrigger>
              <SelectValue placeholder="Choose the match" />
            </SelectTrigger>
            <SelectContent>
              {rightOptions.map((r) => (
                <SelectItem key={r} value={r}>
                  <LessonMarkdown content={r} className="prose-sm" />
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ))}
    </div>
  );
}

/* ─── FILE_UPLOAD ────────────────────────────────────────────────────── */

/**
 * Students attach one or more files. Answers are stored as an ARRAY of
 * {fileUrl, fileType, fileName} — `toFileAnswers` reads back the legacy
 * single-object shape too, so an attempt started before this change still
 * shows its files.
 *
 * Uploads go to BlobKind.TestAnswer (student-writable, any content type),
 * NOT TestQuestionImage — that kind is tutor-only and images-only, which
 * silently rejected every student upload.
 */
function FileUpload({ question, value, onChange, disabled, testId }: QuestionRendererProps) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const files = React.useMemo(() => toFileAnswers(value), [value]);

  async function handleFiles(list: FileList) {
    setUploading(true);
    setError(null);
    const uploaded: TestFileAnswer[] = [];

    for (const file of Array.from(list)) {
      const t = toast.loading(`Uploading ${file.name}…`);
      try {
        const { url } = await uploadFile({
          kind: BlobKind.TestAnswer,
          pathname: testAnswerPath(testId, question.id, file.name),
          file,
        });
        uploaded.push({
          fileUrl: url,
          fileType: file.type || "OTHER",
          fileName: file.name,
        });
        toast.success(`Uploaded ${file.name}.`, { id: t });
      } catch (err) {
        const message = err instanceof Error ? err.message : "The upload failed. Check your connection and try again.";
        // Surface it both ways: the toast for the moment, the inline message
        // so the student still sees why nothing attached after it fades.
        toast.error(`${file.name}: ${message}`, { id: t });
        setError(message);
      }
    }

    if (uploaded.length > 0) {
      // Read from `files` (already normalised) so appending to a legacy
      // single-object answer upgrades it to the array shape.
      onChange([...files, ...uploaded]);
    }
    setUploading(false);
  }

  function removeAt(i: number) {
    const next = files.filter((_, idx) => idx !== i);
    onChange(next.length > 0 ? next : null);
  }

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        disabled={disabled || uploading}
        onChange={(e) => {
          const list = e.target.files;
          if (list && list.length > 0) void handleFiles(list);
          e.target.value = "";
        }}
      />

      {files.length > 0 && (
        <ul className="space-y-2">
          {files.map((f, i) => (
            <li key={`${f.fileUrl}-${i}`}>
              <Card className="flex items-center gap-3 p-3">
                <div className="bg-brand-terracotta/12 text-brand-terracotta flex size-9 items-center justify-center rounded-md">
                  <FileText className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">
                    {f.fileName}
                  </p>
                  <a
                    href={f.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-muted-foreground hover:text-foreground text-xs"
                  >
                    Open file
                  </a>
                </div>
                {!disabled && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => removeAt(i)}
                    aria-label={`Remove ${f.fileName}`}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}

      {!disabled && (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={disabled || uploading}
          className="border-input bg-muted/30 hover:border-brand-terracotta/40 flex w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed p-6 text-sm transition-colors disabled:opacity-60"
        >
          {uploading ? (
            <Loader2 className="text-brand-terracotta size-5 animate-spin" />
          ) : (
            <Upload className="text-brand-terracotta size-5" />
          )}
          <p className="text-muted-foreground">
            {uploading
              ? "Uploading…"
              : files.length > 0
                ? "Add another file"
                : "Click to upload a file"}
          </p>
        </button>
      )}

      {error && (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
