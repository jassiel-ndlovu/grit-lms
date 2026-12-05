"use client";

/** Shows a one-time sign-in code once, with Copy. A keeps no readable copy. */

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function SignInCodeDialog({ code, onClose }: { code: string | null; onClose: () => void }) {
  return (
    <Dialog open={code !== null} onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>One-time sign-in code</DialogTitle>
          <DialogDescription>Give them this code. It is shown only now; they choose their own password when they sign in with it.</DialogDescription>
        </DialogHeader>
        <p className="bg-muted rounded-md p-3 text-center font-mono text-lg tracking-widest">{code}</p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(code ?? "")}>
            Copy code
          </Button>
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
