/* What a row of the jump dialog shows, enough to pick the right one: a work item's id, state and assignee, a person's
 * work in progress, a sprint's dates, a view's query. Prose in proportional figures; ids and counts tabular. */

import { Avatar, AvatarFallback } from "@basis/ui";
import type { ReactElement } from "react";

import type { IterationOutput, RowOutput } from "#api/client.ts";
import { initials } from "#board/rows.ts";
import { dayOf, shortDay } from "#components/viz/scale.ts";

/** A state's dot by its category: grey to do, blue in progress, violet resolved, green done. */
const stateDots: Readonly<Record<RowOutput["category"], string>> = {
  Completed: "size-2 shrink-0 rounded-full bg-success",
  InProgress: "size-2 shrink-0 rounded-full bg-info",
  Proposed: "size-2 shrink-0 rounded-full bg-control-off",
  Removed: "size-2 shrink-0 rounded-full border border-control-off",
  Resolved: "size-2 shrink-0 rounded-full bg-chart-7",
  Unknown: "size-2 shrink-0 rounded-full border border-control-off",
};

function ItemRow({ row }: { readonly row: RowOutput }): ReactElement {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">{row.id}</span>
      <span className="min-w-0 flex-1 truncate">{row.title}</span>
      <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span aria-hidden className={stateDots[row.category]} />
        {row.state}
      </span>
      <span className="hidden w-28 shrink-0 truncate text-right text-xs text-muted-foreground sm:inline">
        {row.assignee ?? "Unassigned"}
      </span>
    </span>
  );
}

function PersonRow({
  name,
  doing,
  limit,
}: {
  readonly name: string;
  readonly doing: number;
  readonly limit: number;
}): ReactElement {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <Avatar size="sm" aria-hidden>
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span
        className={
          doing > limit
            ? "shrink-0 text-xs text-warning tabular-nums"
            : "shrink-0 text-xs text-muted-foreground tabular-nums"
        }
      >
        {doing} in progress
      </span>
    </span>
  );
}

/** A sprint's dates: `23 Nov – 4 Dec`. */
function datesOf(sprint: IterationOutput): string {
  if (sprint.start === null || sprint.finish === null) {
    return "";
  }
  return `${shortDay(dayOf(sprint.start))} – ${shortDay(dayOf(sprint.finish))}`;
}

function SprintRow({ sprint }: { readonly sprint: IterationOutput }): ReactElement {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="min-w-0 flex-1 truncate">{sprint.name}</span>
      {sprint.bucket === "current" ? (
        <span className="shrink-0 text-xs font-medium text-info">Current</span>
      ) : null}
      <span className="shrink-0 text-xs text-muted-foreground">{datesOf(sprint)}</span>
    </span>
  );
}

function ViewRow({ name, query }: { readonly name: string; readonly query: string }): ReactElement {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="shrink-0">{name}</span>
      <span className="min-w-0 flex-1 truncate text-right font-mono text-xs text-muted-foreground">
        {query}
      </span>
    </span>
  );
}

export { ItemRow, PersonRow, SprintRow, ViewRow };
