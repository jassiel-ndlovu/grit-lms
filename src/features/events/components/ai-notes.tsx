"use client";

/**
 * Notes from a class's transcript, on the class page (contracts/viewer.md,
 * Draft 1.28; Pro). The tutor pastes the transcript or chooses the meeting's
 * transcript file (read here, never uploaded). The draft shows what students
 * would get as a lesson, and the follow-ups that stay with the tutor. Adding
 * the lesson is the only thing that saves anything.
 */

import * as React from "react";
import { Check, Copy, FileUp, Loader2, NotebookPen } from "lucide-react";
import { toast } from "sonner";

import LessonMarkdown from "@/app/components/markdown";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useReadOnly } from "@/components/shell/workspace-access";
import { sessionNotesAction } from "@/features/ai-assist/actions";
import type { NotesDraft } from "@/features/ai-assist/pro";
import { AiError, AiLeftLine, AiWorking, aiData, useAiLeft, useAiRun } from "@/features/courses/components/ai-help";
import type { AiFeature, AiHelp, AiLeft } from "@/features/courses/lib/ai-help";
import { draftMarkdown, plainMaths } from "@/features/courses/lib/ai-text";
import { createLessonsFromDraft } from "@/features/lessons/actions";

import { TRANSCRIPT_MAX, notesLessonMarkdown, notesTitle, recapText, transcriptFileProblem, transcriptProblem } from "../lib/ai-notes";

type NotesInput = { courseId: string; transcript: string; title?: string };

async function draft(input: NotesInput): Promise<NotesDraft> {
  return aiData(await sessionNotesAction(input), "The notes didn't arrive. Try again.");
}

async function addLesson(courseId: string, title: string, description: string): Promise<void> {
  aiData(await createLessonsFromDraft({ courseId, groups: [{ title: null, lessons: [{ title, description, topics: [] }] }] }), "The lesson wasn't added. Try again.");
}

export function AiSessionNotes({ help, sessionTitle, day, defaultTranscript = "", runWith = draft, addWith = addLesson, loadLeft }: {
  help: AiHelp;
  sessionTitle: string;
  /** "25 November", for the lesson's title. */
  day: string;
  /** For samples. */
  defaultTranscript?: string;
  runWith?: (input: NotesInput) => Promise<NotesDraft>;
  addWith?: (courseId: string, title: string, description: string) => Promise<void>;
  loadLeft?: (courseId: string) => Promise<Partial<Record<AiFeature, AiLeft>> | null>;
}) {
  const id = React.useId();
  const readOnly = useReadOnly();
  const fileInput = React.useRef<HTMLInputElement>(null);
  const [open, setOpen] = React.useState(false);
  const [transcript, setTranscript] = React.useState(defaultTranscript);
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [reading, setReading] = React.useState(false);
  const [title, setTitle] = React.useState(() => notesTitle(sessionTitle, day));
  const [adding, setAdding] = React.useState(false);
  const [added, setAdded] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const ai = useAiRun<NotesDraft>();
  const left = useAiLeft(help.courseId, "NOTES", open, loadLeft);
  if (readOnly || !help.pro) return null;

  async function choose(file: File) {
    const bad = transcriptFileProblem(file);
    if (bad) {
      setProblem(bad);
      return;
    }
    setReading(true);
    try {
      setTranscript((await file.text()).slice(0, TRANSCRIPT_MAX));
      setFileName(file.name);
      setProblem(null);
    } catch {
      setProblem("That file couldn't be read. Open it and paste the text instead.");
    } finally {
      setReading(false);
    }
  }

  function start() {
    const bad = transcriptProblem(transcript);
    setProblem(bad);
    if (bad) return;
    setAdded(false);
    void ai.run(() => runWith({ courseId: help.courseId, transcript: transcript.trim(), title: sessionTitle.slice(0, 120) }));
  }

  async function add() {
    if (!ai.result) return;
    const name = title.trim();
    if (!name) {
      toast.error("Give the lesson a title.");
      return;
    }
    setAdding(true);
    try {
      await addWith(help.courseId, name.slice(0, 120), notesLessonMarkdown(ai.result.notes));
      setAdded(true);
      toast.success("Lesson added at the end of the course. Students were told.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "The lesson wasn't added. Check your connection and try again.");
    } finally {
      setAdding(false);
    }
  }

  function copy() {
    if (!ai.result) return;
    navigator.clipboard
      .writeText(recapText(ai.result.notes))
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => toast.error("The recap wasn't copied. Select the text and copy it yourself."));
  }

  function again() {
    ai.clear();
    setAdded(false);
  }

  const result = ai.result;
  const followUps = result?.notes.followUps.map((f) => f.trim()).filter(Boolean) ?? [];
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <NotebookPen className="size-4" /> Notes from the transcript
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className={result ? "flex max-h-[90dvh] flex-col sm:max-w-3xl" : "flex max-h-[90dvh] flex-col sm:max-w-lg"}>
          <DialogHeader>
            <DialogTitle>{result ? "Notes from this class" : "Notes from the transcript"}</DialogTitle>
            <DialogDescription>
              {result
                ? "Check them against what was said. Students get the lesson below; your follow-ups stay here."
                : "Use the transcript your meeting app saves. Names of the people speaking and of the class are taken out before the AI reads it."}
            </DialogDescription>
          </DialogHeader>

          <div className="-mx-6 min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-1">
            {ai.pending ? (
              <AiWorking feature="NOTES" />
            ) : result ? (
              <>
                {result.notes.summary.trim() ? (
                  <section aria-labelledby={`${id}-summary`} className="space-y-1">
                    <h3 id={`${id}-summary`} className="text-sm font-medium">Summary</h3>
                    <LessonMarkdown content={draftMarkdown(result.notes.summary)} className="prose-sm" dynamic={false} />
                  </section>
                ) : null}
                {followUps.length ? (
                  <section aria-labelledby={`${id}-follow`} className="border-border bg-muted/40 space-y-1 rounded-md border p-3">
                    <h3 id={`${id}-follow`} className="text-sm font-medium">For you to follow up</h3>
                    <ul className="text-foreground list-disc pl-5 text-sm">
                      {followUps.map((f) => (
                        <li key={f}>{plainMaths(f)}</li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                <section aria-labelledby={`${id}-lesson`} className="border-border space-y-3 rounded-md border">
                  <div className="border-border space-y-1.5 border-b px-3 py-2">
                    <Label id={`${id}-lesson`} htmlFor={`${id}-title`}>Lesson for students</Label>
                    <Input id={`${id}-title`} value={title} maxLength={120} disabled={added} onChange={(e) => setTitle(e.target.value)} />
                  </div>
                  <div className="px-3 pb-3">
                    <LessonMarkdown content={notesLessonMarkdown(result.notes)} className="prose-sm" dynamic={false} />
                  </div>
                </section>
              </>
            ) : (
              <>
                {ai.error ? <AiError>{ai.error}</AiError> : null}
                <div className="space-y-2">
                  <Label htmlFor={`${id}-text`}>Transcript</Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={reading} onClick={() => fileInput.current?.click()}>
                      {reading ? <Loader2 className="size-3.5 animate-spin" /> : <FileUp className="size-3.5" />}
                      Choose the transcript file
                    </Button>
                    <span className="text-muted-foreground min-w-0 truncate text-xs">{fileName ?? ".vtt, .srt or .txt"}</span>
                  </div>
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".vtt,.srt,.txt,text/vtt,text/plain"
                    className="hidden"
                    tabIndex={-1}
                    aria-hidden
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void choose(file);
                    }}
                  />
                  <Textarea
                    id={`${id}-text`}
                    rows={8}
                    value={transcript}
                    maxLength={TRANSCRIPT_MAX}
                    onChange={(e) => {
                      setTranscript(e.target.value);
                      setFileName(null);
                    }}
                    placeholder="Or paste the transcript here"
                    className="max-h-72"
                  />
                  {problem ? <p role="alert" className="text-destructive text-xs">{problem}</p> : null}
                  <p className="text-muted-foreground text-xs">Recordings can&apos;t be read yet, only their transcripts.</p>
                </div>
              </>
            )}
          </div>

          <DialogFooter className="gap-2 sm:items-center sm:justify-between">
            {result ? (
              <>
                <Button type="button" variant="ghost" onClick={again}>
                  Start again
                </Button>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" onClick={copy}>
                    {copied ? <Check className="size-4" /> : <Copy className="size-4" />} {copied ? "Copied" : "Copy the recap"}
                  </Button>
                  <Button type="button" disabled={adding || added} onClick={() => void add()}>
                    {added ? <Check className="size-4" /> : adding ? <Loader2 className="size-4 animate-spin" /> : null}
                    {added ? "Lesson added" : "Add as a lesson"}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <AiLeftLine feature="NOTES" left={left} help={help} />
                <Button type="button" disabled={ai.pending || reading || left?.left === 0} onClick={start}>
                  Write notes
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
