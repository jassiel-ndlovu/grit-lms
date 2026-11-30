"use client";

/**
 * ImportTestDialog — tutor uploads a JSON file (or pastes JSON) to create
 * a new test, or a QTI file or package (.xml, .zip, .imscc) from another
 * platform, which becomes one draft test per quiz (./lib/qti.ts). Also surfaces a "Copy prompt for LLMs" button so tutors
 * can generate tests with the correct schema in ChatGPT / Claude / etc.
 *
 * Flow:
 *   1. Tutor picks a course (skipped if they only own one).
 *   2. Drops a .json file OR pastes into the textarea.
 *   3. Client-side parseTestJson validates + coerces the payload.
 *   4. importTest server action creates the test transactionally.
 *   5. On success we route to the edit page so the tutor can review.
 */

import * as React from "react";
import { useRouter } from "next/navigation";
import { ClipboardCopy, FileUp, Loader2, Sparkles, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { importTest } from "../actions";
import { isQtiPath, readQtiPackage, type QtiResult } from "../lib/qti";
import { parseTestJson, toCreateInput, TEST_JSON_GUIDE } from "../lib/test-io";
import { browserInflateRaw, isZip, readZipText, ZIP_MAX_BYTES } from "../lib/zip";

/** Tests read from a QTI file or package, waiting to be imported. */
type Package = { fileName: string; result: QtiResult };

const DAY = 24 * 60 * 60 * 1000;
const NOTES_SHOWN = 6;

/** What a file is called without its extension, for a test with no title. */
const baseName = (name: string) => name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Imported test";

export interface ImportTestDialogProps {
  courses: { id: string; name: string }[];
}

export function ImportTestDialog({ courses }: ImportTestDialogProps) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [courseId, setCourseId] = React.useState<string>(courses[0]?.id ?? "");
  const [raw, setRaw] = React.useState<string>("");
  const [pending, setPending] = React.useState(false);
  const [copiedGuide, setCopiedGuide] = React.useState(false);
  const [pkg, setPkg] = React.useState<Package | null>(null);
  const [reading, setReading] = React.useState(false);
  const [allNotes, setAllNotes] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  async function readFile(file: File) {
    if (/\.json$/i.test(file.name)) {
      setPkg(null);
      setRaw(await file.text());
      return;
    }
    if (file.size > ZIP_MAX_BYTES) {
      toast.error("That file is over 50 MB.");
      return;
    }
    setReading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let files: Map<string, string>;
      if (isZip(bytes)) {
        files = await readZipText(bytes, browserInflateRaw, isQtiPath);
      } else {
        const text = new TextDecoder("utf-8").decode(bytes);
        // A Nexa test file with another name still imports as one.
        if (text.trimStart().startsWith("{")) {
          setPkg(null);
          setRaw(text);
          return;
        }
        files = new Map([[file.name.endsWith(".xml") ? file.name : `${file.name}.xml`, text]]);
      }
      const result = readQtiPackage(files, baseName(file.name));
      setRaw("");
      setAllNotes(false);
      setPkg({ fileName: file.name, result });
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "We couldn't read that file.");
    } finally {
      setReading(false);
    }
  }

  async function importPackage(p: Package) {
    if (!courseId) {
      toast.error("Choose the course to add the tests to.");
      return;
    }
    setPending(true);
    const due = new Date(Date.now() + 7 * DAY).toISOString();
    const made: string[] = [];
    const failed: string[] = [];
    for (const t of p.result.tests) {
      try {
        const parsed = parseTestJson({ version: 1, title: t.title.slice(0, 200), dueDate: due, timeLimit: t.timeLimit, questions: t.questions });
        const result = await importTest(toCreateInput(parsed, courseId));
        if (result?.serverError || !result?.data?.id) throw new Error(result?.serverError);
        made.push(result.data.id);
      } catch {
        failed.push(t.title);
      }
    }
    setPending(false);
    if (failed.length) {
      toast.error(`We couldn't import ${failed.map((t) => `"${t}"`).join(", ")}. ${made.length ? "The others are in your tests as drafts." : "Try again."}`, { duration: 12_000 });
    }
    if (!made.length) return;
    if (!failed.length) toast.success(made.length === 1 ? "Test imported as a draft." : `${made.length} tests imported as drafts.`);
    setOpen(false);
    setPkg(null);
    if (made.length === 1 && !failed.length) router.push(`/dashboard/tutor-tests/${made[0]}/edit`);
    else router.refresh();
  }

  async function copyGuide() {
    try {
      await navigator.clipboard.writeText(TEST_JSON_GUIDE);
      setCopiedGuide(true);
      setTimeout(() => setCopiedGuide(false), 2000);
    } catch {
      toast.error("We couldn't copy it. Select the text and copy it yourself.");
    }
  }

  async function onImport() {
    if (!courseId) {
      toast.error("Choose the course to add the test to.");
      return;
    }
    if (!raw.trim()) {
      toast.error("Upload a test file, or paste its contents first.");
      return;
    }
    setPending(true);
    try {
      const parsed = parseTestJson(raw);
      const result = await importTest(toCreateInput(parsed, courseId));
      if (result?.serverError) throw new Error(result.serverError);
      const id = result?.data?.id;
      toast.success("Test imported.");
      setOpen(false);
      if (id) {
        router.push(`/dashboard/tutor-tests/${id}/edit`);
      } else {
        router.refresh();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn't import that. Check that it's a Nexa test file.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <FileUp className="size-4" />
          Import a test file
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import a test file</DialogTitle>
          <DialogDescription>
            Upload a test file downloaded from Nexa (.json), or paste its contents. You can also upload a QTI file or a Common Cartridge package (.xml, .zip or .imscc) exported from Canvas, Moodle, Blackboard or another platform. To have an AI chat app write a test, copy the instructions below into it, then paste its answer here.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={copyGuide}
          >
            {copiedGuide ? (
              <>Copied</>
            ) : (
              <>
                <Sparkles className="size-3.5" /> Copy AI instructions
              </>
            )}
          </Button>
          <span className="text-muted-foreground text-xs">
            Tells an AI chat app how to write a test Nexa can import.
          </span>
        </div>

        {courses.length > 1 && (
          <div className="space-y-1.5">
            <label className="text-foreground text-sm font-medium">
              Course
            </label>
            <Select value={courseId} onValueChange={setCourseId}>
              <SelectTrigger>
                <SelectValue placeholder="Choose a course" />
              </SelectTrigger>
              <SelectContent>
                {courses.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <input
          ref={inputRef}
          type="file"
          accept="application/json,.json,.xml,.qti,.zip,.imscc"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void readFile(f);
            e.target.value = "";
          }}
        />

        {pkg ? (
          <PackageSummary pkg={pkg} allNotes={allNotes} onAllNotes={() => setAllNotes(true)} onClear={() => setPkg(null)} />
        ) : (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="import-test-text" className="text-foreground text-sm font-medium">
              Test file contents
            </label>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={reading}
              onClick={() => inputRef.current?.click()}
            >
              {reading ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <FileUp className="size-3.5" />} {reading ? "Reading the file…" : "Upload file"}
            </Button>
          </div>
          <Textarea
            id="import-test-text"
            rows={12}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            placeholder='{"version": 1, "title": "...", ...}'
            className={cn(
              "font-mono text-xs",
              raw.trim() === "" && "text-muted-foreground",
            )}
          />
        </div>
        )}

        <div className="flex items-center justify-between gap-3">
          <p className="text-muted-foreground text-xs">
            {pkg
              ? "Each test is added as a draft, due in a week. Check it and set the date before students see it."
              : "The test is added as a draft, unless the file says it's published. Check it before students see it."}
          </p>
          <Button
            type="button"
            variant="brand"
            onClick={() => (pkg ? void importPackage(pkg) : void onImport())}
            disabled={pending || reading || (pkg ? pkg.result.tests.length === 0 : !raw.trim())}
          >
            {pending && <Loader2 className="size-4 animate-spin" />}
            <ClipboardCopy className="size-4" />
            {pkg && pkg.result.tests.length > 1 ? `Import ${pkg.result.tests.length} tests` : "Import"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** What a QTI file or package holds, and what won't come over. */
function PackageSummary({ pkg, allNotes, onAllNotes, onClear }: { pkg: Package; allNotes: boolean; onAllNotes: () => void; onClear: () => void }) {
  const { tests, notes } = pkg.result;
  const questions = tests.reduce((n, t) => n + t.questions.length, 0);
  const shown = allNotes ? notes : notes.slice(0, NOTES_SHOWN);
  return (
    <div className="border-border space-y-3 rounded-md border p-3" aria-live="polite">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-foreground text-sm font-medium [overflow-wrap:anywhere]">{pkg.fileName}</p>
          <p className="text-muted-foreground text-xs">
            {tests.length
              ? `${tests.length} ${tests.length === 1 ? "test" : "tests"}, ${questions} ${questions === 1 ? "question" : "questions"}`
              : "No tests found. Nexa reads QTI 1.2, 2 and 3, and Common Cartridge packages."}
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClear}>
          <X aria-hidden className="size-3.5" /> Choose another file
        </Button>
      </div>
      {tests.length > 0 && (
        <ul className="text-foreground space-y-0.5 text-sm">
          {tests.map((t, k) => (
            <li key={k} className="flex justify-between gap-3">
              <span className="min-w-0 [overflow-wrap:anywhere]">{t.title}</span>
              <span className="text-muted-foreground shrink-0 tabular-nums">
                {t.questions.length} {t.questions.length === 1 ? "question" : "questions"}
              </span>
            </li>
          ))}
        </ul>
      )}
      {notes.length > 0 && (
        <div className="space-y-1">
          <p className="text-foreground text-xs font-medium">Left out or changed</p>
          <ul className="text-muted-foreground list-disc space-y-0.5 pl-4 text-xs">
            {shown.map((n, k) => (
              <li key={k}>{n}</li>
            ))}
          </ul>
          {!allNotes && notes.length > NOTES_SHOWN && (
            <Button type="button" variant="link" size="sm" className="h-auto px-0 text-xs" onClick={onAllNotes}>
              Show all {notes.length}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
