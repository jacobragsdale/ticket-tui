/* The team's heat grid's cells: each a day's hours tinted by how the day stands, a button that lists the day's entries
 * by work item in a popover when it has any; and the legend under the grid. */

import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  cn,
} from "@basis/ui";
import type { ReactElement, ReactNode } from "react";

import type { DayHoursOutput, RowOutput } from "#api/client.ts";
import { cellStatus, dayLabel, proposedOn } from "#board/hours.ts";
import type { CellStatus } from "#board/hours.ts";
import { ItemLink } from "#components/links.tsx";
import { Amount } from "#components/viz/amount.tsx";

const cellLooks: Readonly<Record<CellStatus, string>> = {
  full: "bg-success-subtle text-foreground",
  missing: "bg-destructive-subtle text-destructive font-medium",
  none: "text-muted-foreground",
  off: "text-muted-foreground",
  proposed: "bg-muted text-muted-foreground",
  short: "bg-warning-subtle text-warning font-medium",
};

const statusWords: Readonly<Record<CellStatus, string>> = {
  full: "full",
  missing: "nothing logged",
  none: "not due",
  off: "time off",
  proposed: "proposed, not known",
  short: "short",
};

const cellBox =
  "flex h-8 w-full min-w-14 items-center justify-center rounded-sm text-sm tabular-nums";

/** A cell's text: "off" for time off, nothing for a day not yet due, else its hours. */
function cellText(status: CellStatus, nothing: boolean, shown: number): ReactNode {
  if (status === "off") {
    return "off";
  }
  if (status === "none" && nothing) {
    return "";
  }
  return <Amount value={shown} />;
}

const legend: readonly { readonly status: CellStatus; readonly label: string }[] = [
  { label: "Full", status: "full" },
  { label: "Short", status: "short" },
  { label: "Missing", status: "missing" },
  { label: "Proposed, not known", status: "proposed" },
];

function HoursLegend({ othersVisible }: { readonly othersVisible: boolean }): ReactElement {
  return (
    <ul
      aria-label="Legend"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
    >
      {legend
        .filter((entry) => othersVisible || entry.status !== "missing")
        .map((entry) => (
          <li key={entry.status} className="flex items-center gap-1.5">
            <span
              aria-hidden
              className={cn("size-3 rounded-sm border border-border", cellLooks[entry.status])}
            />
            {entry.label}
          </li>
        ))}
      <li>off: time off</li>
      <li>today and later never count as missing</li>
    </ul>
  );
}

/** The entries a day's popover lists: each work item with its hours, then what is proposed. */
function DayEntries({
  day,
  byId,
}: {
  readonly day: DayHoursOutput;
  readonly byId: ReadonlyMap<number, RowOutput>;
}): ReactElement {
  const lines = [
    ...day.entries.map((entry) => ({
      hours: entry.hours,
      key: entry.id,
      proposed: false,
      task: entry.task,
    })),
    ...day.proposed.map((entry) => ({
      hours: entry.hours,
      key: `p${String(entry.task)}`,
      proposed: true,
      task: entry.task,
    })),
  ];
  if (lines.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing logged or proposed.</p>;
  }
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {lines.map((line) => (
        <li key={line.key} className="flex min-w-0 items-center gap-2">
          <ItemLink id={line.task} />
          <span className="flex min-w-0 flex-1">
            <ItemLink id={line.task}>{byId.get(line.task)?.title ?? ""}</ItemLink>
          </span>
          <span
            className={
              line.proposed
                ? "shrink-0 text-muted-foreground tabular-nums"
                : "shrink-0 font-medium tabular-nums"
            }
          >
            <Amount value={line.hours} /> h{line.proposed ? " proposed" : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

function DayCell({
  person,
  day,
  today,
  byId,
}: {
  readonly person: string;
  readonly day: DayHoursOutput;
  readonly today: string;
  readonly byId: ReadonlyMap<number, RowOutput>;
}): ReactElement {
  const status = cellStatus(day, today);
  const shown = status === "proposed" ? proposedOn(day) : day.logged;
  const name = `${person}, ${dayLabel(day.date)}: ${String(shown)} h ${statusWords[status]}`;
  const text = cellText(status, day.logged === 0, shown);
  if (day.entries.length === 0 && day.proposed.length === 0) {
    return (
      <span title={name} className={cn(cellBox, cellLooks[status])}>
        {text}
      </span>
    );
  }
  return (
    <Popover>
      <PopoverTrigger title={name} aria-label={name} className="flex w-full">
        <span
          className={cn(
            cellBox,
            cellLooks[status],
            "cursor-pointer hover:ring-1 hover:ring-border in-focus-visible:ring-2 in-focus-visible:ring-ring",
          )}
        >
          {text}
        </span>
      </PopoverTrigger>
      <PopoverContent className="w-80">
        <div className="flex flex-col gap-2 proportional-nums">
          <PopoverHeader>
            <PopoverTitle>
              {person} · {dayLabel(day.date)}
            </PopoverTitle>
          </PopoverHeader>
          <DayEntries day={day} byId={byId} />
        </div>
      </PopoverContent>
    </Popover>
  );
}

export { DayCell, HoursLegend };
