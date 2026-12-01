"use client";

/**
 * ExportTestButton — client button that calls the exportTestJson action,
 * receives the serialized JSON, and triggers a browser download: Nexa's own
 * file, or a Common Cartridge built in the browser (lib/qti-export.ts).
 *
 * Rendered inside TutorTestActions and (optionally) on the test edit page.
 */

import * as React from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button, type ButtonProps } from "@/components/ui/button";

import { exportTestJson } from "../actions";
import { cartridgeFileName, testsToCartridge, type ExportTest } from "../lib/qti-export";
import { writeZip } from "../lib/zip-write";

export interface ExportTestButtonProps {
  testId: string;
  label?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
  /** "cartridge": a Common Cartridge (.imscc) that Canvas, Moodle and Blackboard import. Default: Nexa's own file. */
  format?: "nexa" | "cartridge";
}

export function ExportTestButton({
  testId,
  label = "Download test file",
  variant = "outline",
  size = "sm",
  className,
  format = "nexa",
}: ExportTestButtonProps) {
  const [pending, setPending] = React.useState(false);

  async function onClick() {
    setPending(true);
    try {
      const result = await exportTestJson({ id: testId });
      if (result?.serverError) throw new Error(result.serverError);
      const data = result?.data;
      if (!data) throw new Error("Export returned no payload");

      let blob: Blob;
      let filename = data.filename;
      let notes: string[] = [];
      if (format === "cartridge") {
        const test = JSON.parse(data.json) as ExportTest;
        const pack = testsToCartridge([test], test.title, testId);
        blob = new Blob([writeZip(pack.files) as BlobPart], { type: "application/zip" });
        filename = cartridgeFileName(test.title);
        notes = pack.notes.map((n) => n.replace(/^"[^"]*", /, ""));
      } else {
        blob = new Blob([data.json], { type: "application/json" });
      }

      // Trigger a browser download without leaving the page.
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (notes.length) {
        toast.success("Downloaded for another platform, with changes", {
          description: `${notes.slice(0, 3).map((n) => n.charAt(0).toUpperCase() + n.slice(1)).join(" ")}${notes.length > 3 ? ` And ${notes.length - 3} more.` : ""}`,
          duration: 15000,
        });
      } else {
        toast.success(format === "cartridge" ? "Downloaded for another platform" : "Test file downloaded");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn't download the test. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      onClick={onClick}
      disabled={pending}
      className={className}
    >
      {pending ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
      {label}
    </Button>
  );
}
