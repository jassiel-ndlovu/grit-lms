"use client";

/**
 * Draw a diagram with AI, from the lesson editor (contracts/viewer.md, Draft
 * 1.28; Pro). The tutor describes it, sees it, checks the description a
 * screen reader will give, and inserts it where the cursor is. It's uploaded
 * only then, as an .svg file; nothing is saved until they save the lesson.
 */

import * as React from "react";
import type { Editor } from "@tiptap/core";
import { Loader2, Shapes } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useReadOnly } from "@/components/shell/workspace-access";
import { diagramAction } from "@/features/ai-assist/actions";
import type { DiagramDraft } from "@/features/ai-assist/pro";
import { AiError, AiLeftLine, AiWorking, aiData, useAiLeft, useAiRun } from "@/features/courses/components/ai-help";
import type { AiFeature, AiHelp, AiLeft } from "@/features/courses/lib/ai-help";
import { plainMaths } from "@/features/courses/lib/ai-text";
import { uploadFile } from "@/lib/blob/client";
import { BlobKind, lessonAttachmentPath } from "@/lib/blob/paths";
import { cn } from "@/lib/utils";

import { ALT_MAX, DIAGRAM_MAX, DIAGRAM_WIDTH, diagramAlt, diagramFileName, diagramProblem, svgDataUrl, withBackground } from "../lib/ai-diagram";

type Style = "simple" | "detailed";
type DiagramInput = { courseId: string; description: string; style: Style };

async function draw(input: DiagramInput): Promise<DiagramDraft> {
  return aiData(await diagramAction(input), "The diagram didn't arrive. Try again.");
}

async function upload(courseId: string, file: File): Promise<string> {
  const { url } = await uploadFile({ kind: BlobKind.LessonAttachment, pathname: lessonAttachmentPath(courseId, "ai-diagrams", file.name), file });
  return url;
}

export function AiDiagram({ editor, help, runWith = draw, uploadWith = upload, loadLeft }: {
  editor: Editor;
  help: AiHelp;
  /** For samples. */
  runWith?: (input: DiagramInput) => Promise<DiagramDraft>;
  uploadWith?: (courseId: string, file: File) => Promise<string>;
  loadLeft?: (courseId: string) => Promise<Partial<Record<AiFeature, AiLeft>> | null>;
}) {
  const id = React.useId();
  const readOnly = useReadOnly();
  const [open, setOpen] = React.useState(false);
  const [description, setDescription] = React.useState("");
  const [style, setStyle] = React.useState<Style>("simple");
  const [problem, setProblem] = React.useState<string | null>(null);
  const [alt, setAlt] = React.useState("");
  const [inserting, setInserting] = React.useState(false);
  const ai = useAiRun<DiagramDraft>();
  const left = useAiLeft(help.courseId, "DIAGRAM", open, loadLeft);
  if (readOnly || !help.pro) return null;

  async function start() {
    const bad = diagramProblem(description);
    setProblem(bad);
    if (bad) return;
    const d = await ai.run(() => runWith({ courseId: help.courseId, description: description.trim(), style }));
    if (d) setAlt(diagramAlt(d.altText, d.title));
  }

  async function insert() {
    const d = ai.result;
    if (!d) return;
    setInserting(true);
    try {
      const file = new File([withBackground(d.svg)], diagramFileName(d.title), { type: "image/svg+xml" });
      const src = await uploadWith(help.courseId, file);
      const text = diagramAlt(alt, d.title);
      editor.chain().focus().insertContent({ type: "image", attrs: { src, alt: text, title: plainMaths(d.title).trim() || null, width: DIAGRAM_WIDTH } }).run();
      setOpen(false);
      ai.clear();
      setDescription("");
      toast.success("Diagram added. Save the lesson to keep it.");
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "The diagram didn't upload. Check your connection and try again.");
    } finally {
      setInserting(false);
    }
  }

  const result = ai.result;
  return (
    <>
      {/* mousedown keeps the editor's cursor, where the diagram goes. */}
      <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(true)}>
        <Shapes className="size-3.5" /> Draw a diagram with AI
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="flex max-h-[90dvh] flex-col sm:max-w-xl"
          // Portals keep React events: a form submit here must not save the lesson.
          onSubmit={(e) => e.stopPropagation()}
        >
          <DialogHeader>
            <DialogTitle>{result ? plainMaths(result.title) || "Your diagram" : "Draw a diagram with AI"}</DialogTitle>
            <DialogDescription>
              {result
                ? "Check the labels and values before you add it. It goes where your cursor was."
                : "Say what to draw and what to label. Diagrams work best for shapes, graphs, cycles and processes."}
            </DialogDescription>
          </DialogHeader>

          <div className="-mx-6 min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-1">
            {ai.pending ? (
              <AiWorking feature="DIAGRAM" />
            ) : result ? (
              <>
                <div className="border-border bg-muted/30 flex justify-center rounded-md border p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a data URL the image optimiser can't take */}
                  <img src={svgDataUrl(withBackground(result.svg))} alt={alt} className="max-h-[45dvh] w-auto max-w-full" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-alt`}>Description for screen readers</Label>
                  <Textarea id={`${id}-alt`} rows={3} value={alt} maxLength={ALT_MAX} onChange={(e) => setAlt(e.target.value)} />
                </div>
              </>
            ) : (
              <>
                {ai.error ? <AiError>{ai.error}</AiError> : null}
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-what`}>What to draw</Label>
                  <Textarea
                    id={`${id}-what`}
                    rows={4}
                    value={description}
                    maxLength={DIAGRAM_MAX}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="A right-angled triangle with sides 3, 4 and 5, the right angle marked and the hypotenuse labelled c"
                  />
                  {problem ? <p role="alert" className="text-destructive text-xs">{problem}</p> : null}
                </div>
                <div role="radiogroup" aria-label="How much detail" className="grid gap-2 sm:grid-cols-2">
                  {(
                    [
                      ["simple", "Simple", "Clean lines and few labels."],
                      ["detailed", "Detailed", "More labels and parts, for revision."],
                    ] as const
                  ).map(([value, label, hint]) => (
                    <label key={value} className={cn("border-border flex cursor-pointer items-start gap-3 rounded-md border p-3", style === value && "border-primary")}>
                      <input type="radio" name={`${id}-style`} value={value} checked={style === value} onChange={() => setStyle(value)} className="accent-primary mt-1 size-4" />
                      <span className="text-sm">
                        <span className="text-foreground block font-medium">{label}</span>
                        <span className="text-muted-foreground block text-xs">{hint}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>

          <DialogFooter className="gap-2 sm:items-center sm:justify-between">
            {result ? (
              <>
                <Button type="button" variant="ghost" disabled={inserting} onClick={() => ai.clear()}>
                  Change the description
                </Button>
                <Button type="button" disabled={inserting} onClick={() => void insert()}>
                  {inserting ? <Loader2 className="size-4 animate-spin" /> : null}
                  Add to the lesson
                </Button>
              </>
            ) : (
              <>
                <AiLeftLine feature="DIAGRAM" left={left} help={help} />
                <Button type="button" disabled={ai.pending || left?.left === 0} onClick={() => void start()}>
                  Draw it
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
