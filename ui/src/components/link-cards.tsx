/* What a link's hover card shows: a person's load and where to go next, a work item's row, a sprint's dates. Each
 * reads the board only while its card is open, so a page of links costs nothing until one is hovered. */

import { Badge, DateTime } from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import type { IterationOutput, RowOutput } from "#api/client.ts";
import { filterQuery, itemsSearch } from "#board/filters.ts";
import { loadParts, personLoad, personWords } from "#board/people.ts";
import { leaf, shareOf } from "#board/rows.ts";
import { useBoard } from "#board/store.ts";
import { CodeChip, PriorityChip, StateChip, TypeIcon } from "#components/chips.tsx";
import { AgeMeter, Blocked, Carried, Quiet, Untouched } from "#components/signals.tsx";
import { SegmentBar } from "#components/viz/segment-bar.tsx";
import { stageTones } from "#components/viz/tones.ts";

function CardLinks({ children }: { readonly children: ReactNode }): ReactElement {
  return <span className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-xs">{children}</span>;
}

/** A next step's text at a card's foot, in the primary colour: the one place a link is coloured, since it stands
 * alone. */
const nextStep = "text-primary underline-offset-2 hover:underline";

function WipMeter({ wip, limit }: { readonly wip: number; readonly limit: number }): ReactElement {
  const over = limit > 0 && wip > limit;
  return (
    <span className="flex flex-col gap-1">
      <span className="flex items-center gap-2 text-xs">
        <span className="whitespace-nowrap text-muted-foreground">In progress</span>
        <span className="ml-auto whitespace-nowrap tabular-nums">
          {wip} of {limit}
        </span>
        {over ? <Badge variant="warning">over the limit</Badge> : null}
      </span>
      <span aria-hidden className="flex h-1.5 w-full overflow-hidden rounded-full bg-border">
        <span
          className={over ? "h-full w-(--fill) bg-warning" : "h-full w-(--fill) bg-info"}
          style={{ "--fill": shareOf(wip, Math.max(limit, wip)) }}
        />
      </span>
    </span>
  );
}

/** A person's load: work in progress against the soft limit, their open work by column, and where to go next. */
function PersonCard({ name }: { readonly name: string | null }): ReactElement {
  const { snapshot } = useBoard();
  const load = personLoad(snapshot?.rows ?? [], name);
  const counts = [
    ["To do", load.todo],
    ["Doing", load.doing],
    ["In review", load.review],
    ["Quiet", load.quiet],
    ["Blocked", load.blocked],
  ] as const;
  return (
    <span className="flex flex-col gap-2">
      <span className="font-medium">{name ?? "Unassigned"}</span>
      {name === null ? null : <WipMeter wip={load.wip} limit={snapshot?.settings.wipLimit ?? 0} />}
      <SegmentBar
        segments={loadParts(load).map((part) => ({
          key: part.key,
          label: part.label,
          tone: stageTones[part.key],
          value: part.count,
        }))}
        label={`${String(load.todo + load.wip)} open`}
        size="xs"
      />
      <span className="grid grid-cols-2 gap-x-3 text-xs">
        {counts.map(([label, count]) => (
          <span key={label} className="flex justify-between">
            <span className="text-muted-foreground">{label}</span>
            <span className="tabular-nums">{count}</span>
          </span>
        ))}
      </span>
      <CardLinks>
        {name === null ? null : (
          <Link to="/people/$name" params={{ name }}>
            <span className={nextStep}>Open page</span>
          </Link>
        )}
        <Link to="/items" search={itemsSearch(filterQuery("assignee", name))}>
          <span className={nextStep}>
            {name === null
              ? "Unassigned items"
              : `${personWords(snapshot?.me === name).Heading} items`}
          </span>
        </Link>
        <Link to="/attention">
          <span className={nextStep}>In Attention</span>
        </Link>
      </CardLinks>
    </span>
  );
}

/** A row's signals on one wrapping line, as a preview shows them. */
function ItemSignals({ row }: { readonly row: RowOutput }): ReactElement {
  return (
    <span className="flex flex-wrap items-center gap-2 text-xs empty:hidden">
      <AgeMeter row={row} />
      <Quiet row={row} />
      <Carried row={row} />
      <CodeChip code={row.code} />
      <Blocked row={row} />
      <Untouched row={row} />
    </span>
  );
}

/** A work item's row: its type, id and priority, its title, state, assignee, sprint and area, and its signals. */
function ItemCard({ id }: { readonly id: number }): ReactElement {
  const row = useBoard().byId.get(id);
  if (row === undefined) {
    return <span className="text-muted-foreground">Item {id} is not on the board.</span>;
  }
  return (
    <span className="flex flex-col gap-2">
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <TypeIcon type={row.type} label />
        <span className="tabular-nums">{row.id}</span>
        <PriorityChip priority={row.priority} />
      </span>
      <span className="font-medium">{row.title}</span>
      <span className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <StateChip state={row.state} category={row.category} />
        <span className="truncate">{row.assignee ?? "Unassigned"}</span>
        <span className="truncate text-muted-foreground">{leaf(row.iteration)}</span>
        <span className="truncate text-muted-foreground">{leaf(row.area)}</span>
      </span>
      <ItemSignals row={row} />
    </span>
  );
}

const bucketWords: Readonly<Record<NonNullable<IterationOutput["bucket"]>, string>> = {
  backlog: "Backlog: no sprint",
  current: "The current sprint",
  future: "A future sprint",
  past: "A past sprint",
};

/** The length of a date in an ISO time: the API sends a sprint's day as midnight UTC, which is the day itself. */
const dayLength = 10;

/** A sprint's name, path, dates and whether it is current, past or future. */
function SprintCard({
  iteration,
  path,
}: {
  readonly iteration: IterationOutput | undefined;
  readonly path: string;
}): ReactElement {
  const start = iteration?.start ?? null;
  const finish = iteration?.finish ?? null;
  const bucket = iteration?.bucket ?? null;
  return (
    <span className="flex flex-col gap-1">
      <span className="font-medium">{iteration?.name ?? leaf(path)}</span>
      <span className="text-xs break-all text-muted-foreground">{path}</span>
      {start === null ? null : (
        <span className="text-xs">
          <DateTime value={start.slice(0, dayLength)} show="date" />
          {finish === null ? null : (
            <>
              {" to "}
              <DateTime value={finish.slice(0, dayLength)} show="date" />
            </>
          )}
        </span>
      )}
      <span className="text-xs">
        {bucket === null ? "Not a sprint the team follows" : bucketWords[bucket]}
      </span>
      <CardLinks>
        <Link to="/items" search={itemsSearch(filterQuery("iteration", path))}>
          <span className={nextStep}>Its items</span>
        </Link>
      </CardLinks>
    </span>
  );
}

export { ItemCard, PersonCard, SprintCard };
