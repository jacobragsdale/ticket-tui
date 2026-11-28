/* The card every board draws for a work item, inside the board's own button, so nothing in it is a link or a button:
 * its type, id and priority on the first line with the age meter at its end, the title, then a quiet footer of who
 * holds it (when asked), its code, its children's progress, its exceptions and its tags. Work gone quiet keeps its
 * card as it is, but for a muted title and a quiet marker saying how long. */

import { Avatar, AvatarFallback, cn } from "@basis/ui";
import type { ReactElement } from "react";

import type { RowOutput } from "#api/client.ts";
import { faded, initials } from "#board/rows.ts";
import { CodeChip, PriorityChip, TypeIcon } from "#components/chips.tsx";
import {
  AgeMeter,
  Blocked,
  Carried,
  ChildrenProgress,
  Quiet,
  Untouched,
} from "#components/signals.tsx";

function TicketCard({
  row,
  showAssignee,
  density = "comfortable",
}: {
  readonly row: RowOutput;
  /** Whether the footer starts with the holder's initials; off on a board whose lanes are people. */
  readonly showAssignee: boolean;
  /** `compact` leaves out the footer and keeps the title to one line, as the plan's compact density does. */
  readonly density?: "comfortable" | "compact";
}): ReactElement {
  const compact = density === "compact";
  return (
    <span className="flex min-w-0 flex-col gap-1.5">
      <span className="flex items-center gap-2 text-xs">
        <TypeIcon type={row.type} />
        <span className="text-muted-foreground tabular-nums">{row.id}</span>
        <PriorityChip priority={row.priority} />
        <span className="ml-auto flex items-center gap-2">
          <Carried row={row} />
          <AgeMeter row={row} />
        </span>
      </span>
      <span
        className={cn(
          compact ? "truncate text-sm" : "line-clamp-2 text-sm",
          faded(row) ? "text-muted-foreground" : null,
        )}
      >
        {row.title}
      </span>
      {compact ? null : (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs empty:hidden">
          {showAssignee && row.assignee !== null ? (
            <span title={row.assignee}>
              <Avatar size="sm" aria-hidden>
                <AvatarFallback>{initials(row.assignee)}</AvatarFallback>
              </Avatar>
              <span className="sr-only">{row.assignee}</span>
            </span>
          ) : null}
          <Quiet row={row} label />
          <CodeChip code={row.code} />
          <ChildrenProgress done={row.childrenDone} total={row.childrenTotal} />
          <Blocked row={row} />
          <Untouched row={row} />
          {row.tags.length === 0 ? null : (
            <span className="truncate text-muted-foreground">{row.tags.join(" · ")}</span>
          )}
        </span>
      )}
    </span>
  );
}

export { TicketCard };
