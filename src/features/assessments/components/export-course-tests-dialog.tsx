"use client";

/**
 * "Download a course's tests": every test on one course in one Common
 * Cartridge for Canvas, Moodle or Blackboard (lib/qti-export.ts). Built in
 * the browser, like a single test's download.
 */

import * as React from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import { exportCourseTests } from "../actions";
import { cartridgeFileName, testsToCartridge, type ExportTest } from "../lib/qti-export";
import { writeZip } from "../lib/zip-write";

export function ExportCourseTestsDialog({ courses }: { courses: Array<{ id: string; name: string }> }) {
  const [open, setOpen] = React.useState(false);
  const [courseId, setCourseId] = React.useState(courses[0]?.id ?? "");
  const [drafts, setDrafts] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [notes, setNotes] = React.useState<string[] | null>(null);

  async function download() {
    setPending(true);
    setNotes(null);
    try {
      const r = await exportCourseTests({ courseId, drafts });
      if (r?.serverError) throw new Error(r.serverError);
      if (!r?.data) throw new Error("We couldn't download the tests. Try again.");
      const tests = JSON.parse(r.data.json) as ExportTest[];
      if (!tests.length) {
        toast.error(drafts ? "This course has no tests yet." : "This course has no published tests. Tick Include drafts to download those.");
        return;
      }
      const pack = testsToCartridge(tests, r.data.courseName, courseId);
      const blob = new Blob([writeZip(pack.files) as BlobPart], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = cartridgeFileName(`${r.data.courseName} tests`);
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${tests.length} ${tests.length === 1 ? "test" : "tests"}`);
      // The changes stay listed in the dialog, where there's room to read them.
      if (pack.notes.length) setNotes(pack.notes);
      else setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn't download the tests. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setNotes(null);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={!courses.length}>
          <Download className="size-4" /> Download a course&apos;s tests
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Download a course&apos;s tests</DialogTitle>
          <DialogDescription>
            One file with every test on the course, for Canvas, Moodle or Blackboard. Questions those platforms can&apos;t mark the same way become
            written ones, and we list them.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Select value={courseId} onValueChange={setCourseId}>
            <SelectTrigger aria-label="Course">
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
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={drafts} onChange={(e) => setDrafts(e.target.checked)} className="accent-brand-terracotta size-4" />
            Include drafts
          </label>
          {notes ? (
            <div aria-live="polite" className="border-border max-h-56 space-y-1 overflow-y-auto rounded-md border p-3 text-xs">
              <p className="text-foreground font-medium">What changed in the file</p>
              <ul className="text-muted-foreground list-disc space-y-0.5 pl-4">
                {notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="brand" disabled={!courseId || pending} onClick={download}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} Download
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
