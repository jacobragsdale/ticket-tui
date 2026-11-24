/* The card every board draws for a work item: its id, type and priority on the first line, its title, and under it
 * who holds it, the code chip and the tags. Compact density is the first line and the title alone. */

import { Badge } from "@basis/ui";
import type { ReactElement } from "react";

import type { RowOutput } from "#api/client.ts";
import { faded, initials } from "#board/rows.ts";
import { CodeChip, PriorityBadge } from "#components/chips.tsx";
import { AgeBar, Blocked, Carried, Quiet, Untouched } from "#components/signals.tsx";

function TicketCard({
  row,
  showAssignee,
}: {
  readonly row: RowOutput;
  readonly showAssignee: boolean;
}): ReactElement {
  return (
    <span
      className={
        faded(row) ? "flex min-w-0 flex-col gap-1 opacity-disabled" : "flex min-w-0 flex-col gap-1"
      }
    >
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="tabular-nums">{row.id}</span>
        <span>{row.type}</span>
        <PriorityBadge priority={row.priority} />
        <span className="ml-auto flex items-center gap-2">
          <AgeBar row={row} />
          <Carried row={row} />
        </span>
      </span>
      <span className="line-clamp-2 text-sm">{row.title}</span>
      <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        {showAssignee && row.assignee !== null ? (
          <span title={row.assignee}>{initials(row.assignee)}</span>
        ) : null}
        <Quiet row={row} />
        <CodeChip code={row.code} />
        {row.childrenTotal > 0 ? (
          <span className="tabular-nums">
            {row.childrenDone}/{row.childrenTotal}
          </span>
        ) : null}
        <Blocked row={row} />
        <Untouched row={row} />
        {row.tags.map((tag) => (
          <Badge key={tag} variant="outline">
            {tag}
          </Badge>
        ))}
      </span>
    </span>
  );
}

export { TicketCard };
