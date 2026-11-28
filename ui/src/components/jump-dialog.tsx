/* One dialog to go anywhere: type and it searches work items (by id or the words of their titles, unfinished first),
 * people, sprints (the current first), views (built-in and saved, which open Items) and the pages, and Enter goes to
 * the highlighted one. An empty box lists the items opened lately and the pages. It opens from the header's button,
 * from `t`, and from the palette's "Search or jump to…". */

import { CommandDialog } from "@basis/ui";
import { lazy, Suspense } from "react";
import type { ReactElement } from "react";

import { setJumpOpen, useJumpOpen } from "#board/jump-open.ts";

const JumpCommand = lazy(async () =>
  import("#components/jump-command.tsx").then((module) => ({ default: module.JumpCommand })),
);

/** The dialog, drawn wherever the shell is: its content mounts only while it is open. */
function JumpDialog(): ReactElement {
  const open = useJumpOpen();
  return (
    <CommandDialog
      open={open}
      onOpenChange={setJumpOpen}
      title="Search or jump to"
      description="Search work items, people, sprints, views and pages, and press Enter to go there."
      className="sm:max-w-2xl"
    >
      {open ? (
        <Suspense fallback={<div className="h-12" />}>
          <JumpCommand />
        </Suspense>
      ) : (
        <div />
      )}
    </CommandDialog>
  );
}

export { JumpDialog };
