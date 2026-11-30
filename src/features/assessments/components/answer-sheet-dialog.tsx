"use client";

/**
 * "Answer sheet" for a past paper (contracts/past-papers.md): the tutor
 * types one line per question they mark, and the test's questions are made
 * from it, numbered as on the paper. Rules in lib/answer-sheet.ts.
 */

import * as React from "react";
import { ListOrdered } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

import { choicesWithoutKey, parseAnswerSheet, sheetToQuestions, type SheetQuestion } from "../lib/answer-sheet";
import { blankQuestion, type EditorQuestion } from "./test-question-editor";

const EXAMPLE = "1.1 2\n1.2.1 3 maths\n1.2.2 4\n2.1 6 photo\n3.1 1 choice B";

function toEditor(qs: SheetQuestion[]): EditorQuestion[] {
  return qs.map((q) => ({
    ...blankQuestion(),
    question: q.question,
    type: q.type,
    points: q.points,
    options: q.options,
    answer: q.answer,
    mathMode: q.type === "MATH_EXPRESSION" ? "EQUIVALENT" : null,
    subQuestions: toEditor(q.subQuestions),
  }));
}

export function AnswerSheetDialog({
  questionCount,
  onApply,
  highlight = false,
}: {
  /** Questions already in the test; the sheet replaces them. */
  questionCount: number;
  onApply: (questions: EditorQuestion[]) => void;
  highlight?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  const parsed = React.useMemo(() => parseAnswerSheet(text), [text]);
  const typed = text.trim().length > 0;
  const noKey = parsed.problems.length ? [] : choicesWithoutKey(parsed.nodes);

  function apply() {
    if (parsed.problems.length || !parsed.nodes.length) return;
    onApply(toEditor(sheetToQuestions(parsed.nodes)));
    setOpen(false);
    setText("");
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant={highlight ? "brand" : "outline"} size="sm">
          <ListOrdered className="size-3.5" /> Answer sheet
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Answer sheet</DialogTitle>
          <DialogDescription>
            Type one line for each question you mark, numbered as on the paper: the number, the marks, then how students answer if it isn&apos;t
            written.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <ul className="text-muted-foreground grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
            <li>
              <code className="text-foreground">1.1 2</code> written
            </li>
            <li>
              <code className="text-foreground">1.2 3 maths</code> maths field
            </li>
            <li>
              <code className="text-foreground">2.4 6 photo</code> photo of working
            </li>
            <li>
              <code className="text-foreground">3.1 1 choice B</code> A to D, answer B
            </li>
          </ul>
          <Textarea
            aria-label="Answer sheet"
            rows={10}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={EXAMPLE}
            className="font-mono text-sm"
            spellCheck={false}
          />
          <div aria-live="polite" className="min-h-10 text-sm">
            {!typed ? null : parsed.problems.length ? (
              <ul className="text-destructive space-y-0.5">
                {parsed.problems.slice(0, 6).map((p, i) => (
                  <li key={i}>{p.message}</li>
                ))}
                {parsed.problems.length > 6 ? <li>And {parsed.problems.length - 6} more.</li> : null}
              </ul>
            ) : (
              <div className="space-y-0.5">
                <p className="text-foreground">
                  {parsed.answers} {parsed.answers === 1 ? "question" : "questions"} · {parsed.total} {parsed.total === 1 ? "mark" : "marks"}. Check the total
                  against the paper.
                </p>
                {noKey.length ? (
                  <p className="text-muted-foreground text-xs">
                    No answer yet for {noKey.join(", ")}. Add the letter now, or choose it in the question afterwards.
                  </p>
                ) : null}
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="items-center gap-2 sm:justify-between">
          <p className="text-muted-foreground text-xs">
            {questionCount > 0 ? `This replaces the ${questionCount} ${questionCount === 1 ? "question" : "questions"} below.` : null}
          </p>
          <Button type="button" variant="brand" disabled={!typed || parsed.problems.length > 0} onClick={apply}>
            Make the questions
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
