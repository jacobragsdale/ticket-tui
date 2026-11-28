/* My week's grid, the Hours page's main part: a row per work item I logged or was proposed hours on, by its state dot,
 * id and title; a column per working day, headed by its name and a meter of the day's hours against the day, today's
 * column tinted; each cell a box to type the hours into (an empty box removes them when it loses focus) or, where
 * only a proposal stands, the proposal in a dotted box that one click logs; and the totals row with a tick for a full
 * day, amber for a short one and red for a missing one, today and later never red. */

import { CheckIcon, cn } from "@basis/ui";
import type { ReactElement } from "react";

import type { DayHoursOutput, HoursOutput, RowOutput } from "#api/client.ts";
import { cellStatus, dayLabel, proposedOn, taskHours, tasksOf, useLogHours } from "#board/hours.ts";
import type { CellStatus } from "#board/hours.ts";
import { ItemLink } from "#components/links.tsx";
import { Amount } from "#components/viz/amount.tsx";
import { Meter } from "#components/viz/meter.tsx";

const dotLooks: Readonly<Record<RowOutput["category"], string>> = {
  Completed: "size-2 shrink-0 rounded-full bg-success",
  InProgress: "size-2 shrink-0 rounded-full bg-info",
  Proposed: "size-2 shrink-0 rounded-full border border-muted-foreground",
  Removed: "size-2 shrink-0 rounded-full bg-muted-foreground",
  Resolved: "size-2 shrink-0 rounded-full bg-primary",
  Unknown: "size-2 shrink-0 rounded-full border border-muted-foreground",
};

const boxLook =
  "h-7 w-14 rounded-md px-2 text-right text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

/** A column's cells: today's tinted. */
function columnLook(date: string, today: string): string {
  return date === today ? "bg-muted px-2 py-1" : "px-2 py-1";
}

function Cell({
  day,
  task,
}: {
  readonly day: DayHoursOutput;
  readonly task: number;
}): ReactElement {
  const log = useLogHours();
  const { logged, proposed } = taskHours(day, task);
  const where = `${String(task)} on ${dayLabel(day.date)}`;
  if (logged === 0 && proposed !== undefined) {
    return (
      <button
        type="button"
        title={`Proposed: ${String(proposed)} h. Click to log it.`}
        aria-label={`Log the proposed ${String(proposed)} h on ${where}`}
        className={cn(
          boxLook,
          "cursor-pointer border border-dashed border-muted-foreground text-muted-foreground hover:bg-muted hover:text-foreground",
        )}
        onClick={() => {
          log({ action: "log", date: day.date, hours: proposed, task });
        }}
      >
        <Amount value={proposed} />
      </button>
    );
  }
  return (
    <input
      key={`${day.date}-${String(task)}-${String(logged)}`}
      aria-label={`Hours on ${where}`}
      inputMode="decimal"
      className={cn(
        boxLook,
        "border",
        logged === 0
          ? "border-transparent bg-transparent hover:border-border focus-visible:border-border focus-visible:bg-background"
          : "border-border bg-background",
      )}
      defaultValue={logged === 0 ? "" : String(logged)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        }
      }}
      onBlur={(event) => {
        // A decimal comma reads as a point: "1,5" is an hour and a half.
        const hours = Number(event.target.value.trim().replace(",", ".") || "0");
        if (Number.isNaN(hours) || hours < 0) {
          event.target.value = logged === 0 ? "" : String(logged);
        } else if (hours !== logged) {
          log({ action: "log", date: day.date, hours, task });
        }
      }}
    />
  );
}

/** A work item's heading cell: its state dot, id and title; the time-off task by name. */
function TaskName({
  task,
  row,
  timeOff,
}: {
  readonly task: number;
  readonly row: RowOutput | undefined;
  readonly timeOff: boolean;
}): ReactElement {
  if (timeOff) {
    return <span className="text-muted-foreground">Time off</span>;
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      {row === undefined ? null : (
        <span className={dotLooks[row.category]} title={row.state} aria-hidden />
      )}
      <ItemLink id={task} />
      <span className="flex max-w-36 min-w-0 sm:max-w-64">
        <ItemLink id={task}>{row?.title ?? `Work item ${String(task)}`}</ItemLink>
      </span>
    </span>
  );
}

const totalLooks: Readonly<Record<CellStatus, string>> = {
  full: "text-success",
  missing: "text-destructive",
  none: "text-muted-foreground",
  off: "text-muted-foreground",
  proposed: "text-muted-foreground",
  short: "text-warning",
};

const totalWords: Readonly<Record<CellStatus, string>> = {
  full: "full",
  missing: "nothing logged",
  none: "not due yet",
  off: "time off",
  proposed: "proposed",
  short: "short",
};

function DayTotal({
  day,
  today,
}: {
  readonly day: DayHoursOutput;
  readonly today: string;
}): ReactElement {
  const status = cellStatus(day, today);
  const proposed = proposedOn(day);
  return (
    <span className="flex flex-col items-end gap-0.5">
      <span
        className={cn(
          "inline-flex items-center gap-1 font-medium tabular-nums",
          totalLooks[status],
        )}
        title={`${dayLabel(day.date)}: ${String(day.logged)} of ${String(day.required)} h, ${totalWords[status]}`}
      >
        {status === "full" ? <CheckIcon className="size-3.5" aria-hidden /> : null}
        <Amount value={day.logged} />
      </span>
      {proposed > 0 ? (
        <span className="text-xs text-muted-foreground tabular-nums">
          +<Amount value={proposed} /> proposed
        </span>
      ) : null}
    </span>
  );
}

function DayHead({
  day,
  today,
}: {
  readonly day: DayHoursOutput;
  readonly today: string;
}): ReactElement {
  const isToday = day.date === today;
  return (
    <th
      scope="col"
      aria-current={isToday ? "date" : undefined}
      className={cn(columnLook(day.date, today), "min-w-20 text-right align-bottom font-normal")}
    >
      <span className="flex flex-col items-end gap-1">
        <span
          className={
            isToday
              ? "font-medium whitespace-nowrap text-foreground"
              : "whitespace-nowrap text-muted-foreground"
          }
        >
          {dayLabel(day.date)}
          {isToday ? <span className="sr-only">, today</span> : null}
        </span>
        {day.required > 0 ? (
          <Meter
            value={day.logged}
            limit={day.required}
            unit="h"
            label={`${dayLabel(day.date)}, logged against the day`}
            tone={day.logged >= day.required ? "success" : "info"}
            size="xs"
            text={false}
          />
        ) : (
          <span className="text-xs text-muted-foreground">{day.off ? "off" : "—"}</span>
        )}
      </span>
    </th>
  );
}

function WeekGrid({
  hours,
  byId,
}: {
  readonly hours: HoursOutput;
  readonly byId: ReadonlyMap<number, RowOutput>;
}): ReactElement {
  const days = hours.people[0]?.days ?? [];
  const { today, timeOffTask } = hours;
  const tasks = tasksOf(days, timeOffTask);
  return (
    <div className="min-w-0 overflow-x-auto">
      <table aria-label="My week" className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border">
            <th
              scope="col"
              className="sticky left-0 z-10 bg-background px-2 py-1 text-left align-bottom text-xs font-medium text-muted-foreground"
            >
              Work item
            </th>
            {days.map((day) => (
              <DayHead key={day.date} day={day} today={today} />
            ))}
          </tr>
        </thead>
        <tbody>
          {tasks.length === 0 ? (
            <tr>
              <td colSpan={days.length + 1} className="px-2 py-3 text-muted-foreground">
                Nothing logged or proposed this week.
              </td>
            </tr>
          ) : null}
          {tasks.map((task) => (
            <tr key={task} className="border-b border-border">
              <th
                scope="row"
                className="sticky left-0 z-10 bg-background px-2 py-1 text-left font-normal"
              >
                <TaskName task={task} row={byId.get(task)} timeOff={task === timeOffTask} />
              </th>
              {days.map((day) => (
                <td key={day.date} className={cn(columnLook(day.date, today), "text-right")}>
                  <Cell day={day} task={task} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th
              scope="row"
              className="sticky left-0 z-10 bg-background px-2 py-2 text-left text-xs font-medium text-muted-foreground"
            >
              Day total
            </th>
            {days.map((day) => (
              <td key={day.date} className={cn(columnLook(day.date, today), "align-top")}>
                <DayTotal day={day} today={today} />
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export { WeekGrid };
