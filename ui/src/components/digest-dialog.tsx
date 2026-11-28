/* Today's weekly digest: the week in Markdown, to paste into a message or a mail, with a button that copies it where
 * the browser allows (a secure page) and a box to select it by hand where it does not. */

import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, Textarea } from "@basis/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import { useDigest } from "#board/insights.ts";
import { useBoard } from "#board/store.ts";

/** Copies `text`, then says so. */
function copyThen(text: string, done: () => void): void {
  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(text);
    done();
  };
  copy().catch(reportError);
}

function DigestBody(): ReactElement {
  const digest = useDigest(useBoard().snapshot?.seq, true);
  const [said, setSaid] = useState("Copy");
  const text = digest?.markdown ?? "";
  return (
    <div className="flex flex-col gap-2">
      <Textarea aria-label="Digest" readOnly rows={18} value={text} />
      <Button
        variant="outline"
        size="sm"
        disabled={!globalThis.isSecureContext || text === ""}
        onClick={() => {
          copyThen(text, () => {
            setSaid("Copied");
          });
        }}
      >
        {said}
      </Button>
    </div>
  );
}

function DigestButton(): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          setOpen(true);
        }}
      >
        Weekly digest
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <div className="contents proportional-nums">
            <DialogHeader>
              <DialogTitle>This week</DialogTitle>
            </DialogHeader>
            {open ? <DigestBody /> : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export { DigestButton };
