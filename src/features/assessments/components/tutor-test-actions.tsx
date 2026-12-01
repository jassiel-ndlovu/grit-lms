/* eslint-disable @typescript-eslint/no-unused-vars */

"use client";

/**
 * TutorTestActions — three-dot dropdown on tutor test cards. Surfaces:
 *   - Preview as student → /dashboard/tutor-tests/[id]/preview
 *   - View submissions   → /dashboard/tutor-tests/[id]/submissions
 *   - Edit test          → /dashboard/tutor-tests/[id]/edit
 *   - Export JSON        → download
 *   - Delete             → confirmation AlertDialog → deleteTest action
 */

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Download, Eye, MoreVertical, Pencil, PlayCircle, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { ExportTestButton } from "./export-test-button";

import { deleteTest } from "../actions";

export interface TutorTestActionsProps {
  testId: string;
  testTitle: string;
  courseId: string;
}

export function TutorTestActions({
  testId,
  testTitle,
  courseId,
}: TutorTestActionsProps) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [pending, setPending] = React.useState(false);

  async function onConfirmDelete() {
    setPending(true);
    try {
      const res = await deleteTest({ id: testId });
      if (res?.serverError) throw new Error(res.serverError);
      toast.success(`Deleted "${testTitle}"`);
      setConfirmOpen(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "We couldn't delete the test. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {/* Not modal: a modal menu and the dialog it opens each lock the page, and unlocking in the wrong order leaves it unclickable. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="secondary"
            size="icon"
            className="size-8 shadow-sm"
            onClick={(e) => e.stopPropagation()}
            aria-label={`Actions for ${testTitle}`}
          >
            <MoreVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem asChild>
            <Link href={`/dashboard/tutor-tests/${testId}/preview`}>
              <PlayCircle className="size-4" /> Preview as student
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/dashboard/tutor-tests/${testId}/submissions`}>
              <Eye className="size-4" /> View submissions
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/dashboard/tutor-tests/${testId}/edit`}>
              <Pencil className="size-4" /> Edit
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={(e) => {
              // Prevent the menu from closing before the export completes.
              e.preventDefault();
            }}
            className="p-0"
          >
            {/* Wrap the button so it inherits DropdownMenuItem's row
                styling but keeps its own click handler for the download. */}
            <ExportTestButton
              testId={testId}
              variant="ghost"
              size="sm"
              className="w-full justify-start px-2 h-8"
              label="Download test file"
            />
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={(e) => e.preventDefault()} className="p-0">
            <ExportTestButton
              testId={testId}
              format="cartridge"
              variant="ghost"
              size="sm"
              className="w-full justify-start px-2 h-8"
              label="Download for Canvas, Moodle or Blackboard"
            />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => setConfirmOpen(true)}
          >
            <Trash2 className="size-4" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &quot;{testTitle}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              The test, its questions, students&apos; answers and their marks are all deleted, including marks students have already seen. This can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void onConfirmDelete();
              }}
              disabled={pending}
              className="bg-destructive hover:bg-destructive/90"
            >
              {pending ? "Deleting…" : "Delete test"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
