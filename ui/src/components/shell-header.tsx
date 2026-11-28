/* What the shell's header holds at its end, on every page: the current sprint as a chip that opens it, how the sync is
 * going with a button to pull now, and the button that opens the jump dialog, with the dialog itself. */

import { Button, Kbd, SearchIcon } from "@basis/ui";
import { Link } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import type { ReactElement } from "react";

import { useCurrentSprint } from "#board/current-sprint.ts";
import { openJump, useJumpOpened } from "#board/jump-open.ts";
import { HeaderSync } from "#components/sync-status.tsx";
import { Meter } from "#components/viz/meter.tsx";

const JumpDialog = lazy(async () =>
  import("#components/jump-dialog.tsx").then((module) => ({ default: module.JumpDialog })),
);

/** The jump dialog, loaded the first time it opens, so the first load of every page carries none of it. */
function Jump(): ReactElement | null {
  return useJumpOpened() ? (
    <Suspense fallback={null}>
      <JumpDialog />
    </Suspense>
  ) : null;
}

/** The current sprint: its name, the working days left, and a small meter of the days gone. Nothing when there is no
 * current sprint. */
function SprintChip(): ReactElement | null {
  const sprint = useCurrentSprint();
  if (sprint === null || sprint === undefined) {
    return null;
  }
  const gone = Math.max(0, sprint.workingDays - sprint.daysLeft);
  return (
    <Link
      to="/sprint"
      title={`${sprint.name}: ${String(sprint.daysLeft)} of ${String(sprint.workingDays)} working days left`}
      className="hidden h-8 items-center gap-2 rounded-md px-2 text-xs whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring lg:flex"
    >
      <span className="font-medium">{sprint.name}</span>
      <span className="text-muted-foreground tabular-nums">{sprint.daysLeft}d left</span>
      <span aria-hidden className="flex w-12">
        <Meter
          size="xs"
          text={false}
          value={gone}
          limit={sprint.workingDays}
          label={`${sprint.name}, working days gone`}
        />
      </span>
      <span className="sr-only">
        , {gone} of {sprint.workingDays} working days gone
      </span>
    </Link>
  );
}

/** The button that opens the jump dialog: a search box's look, its key beside it. */
function JumpButton(): ReactElement {
  return (
    <Button
      variant="outline"
      size="sm"
      aria-keyshortcuts="t"
      onClick={openJump}
      className="md:w-56"
    >
      <SearchIcon />
      <span className="sr-only flex-1 text-left font-normal text-muted-foreground md:not-sr-only">
        Search or jump to…
      </span>
      <Kbd className="hidden md:inline-flex">T</Kbd>
    </Button>
  );
}

function ShellHeader(): ReactElement {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <SprintChip />
      <HeaderSync />
      <JumpButton />
      <Jump />
    </div>
  );
}

export { ShellHeader };
