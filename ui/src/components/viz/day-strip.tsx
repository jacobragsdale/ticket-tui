/* One small cell per day over a range, filled by how much happened: none, some or more, so a week or a sprint of
 * activity reads at a glance. Weekends with nothing are hollow, lighter than an empty working day. Each cell's title
 * says its day and count, "Tue 24 Nov: 3 events", and a cell with a target opens what it counts. */

import { cn } from "@basis/ui";
import type { ReactElement } from "react";

import { targetsFit, usePlotWidth } from "#components/viz/fit.ts";
import { Mark } from "#components/viz/mark.tsx";
import { daysBetween, dayOf, isWeekend, longDay, shortDay } from "#components/viz/scale.ts";
import { amount } from "#components/viz/text.ts";
import { chosen } from "#components/viz/tones.ts";
import type { MarkTarget } from "#components/viz/tones.ts";

interface Day {
  /** The day, as an ISO date or date-time. */
  readonly date: string;
  readonly count: number;
  readonly target?: MarkTarget | undefined;
}

/** From how many a day counts as "more" unless told. */
const moreFrom = 3;
const events: readonly [string, string] = ["event", "events"];

/** A cell's fill by how much happened, and a hollow one for an empty weekend. */
const cellLooks = {
  more: "h-3 w-full rounded-sm bg-seq-7",
  none: "h-3 w-full rounded-sm bg-muted",
  rest: "h-3 w-full rounded-sm border border-border",
  some: "h-3 w-full rounded-sm bg-seq-4",
} as const;

function cellOf(count: number, more: number, weekend: boolean): keyof typeof cellLooks {
  if (count >= more) {
    return "more";
  }
  if (count > 0) {
    return "some";
  }
  return weekend ? "rest" : "none";
}

/** The strip's words: `Activity on 73001, 9 Nov to 27 Nov: 10 events on 4 days (Tue 10 Nov 1, …)`. */
function stripName(
  label: string,
  range: readonly Temporal.PlainDate[],
  byDay: ReadonlyMap<string, Day>,
  counted: (count: number) => string,
): string {
  const countOf = (day: Temporal.PlainDate): number => byDay.get(day.toString())?.count ?? 0;
  const busy = range.filter((day) => countOf(day) > 0);
  const total = busy.reduce((sum, day) => sum + countOf(day), 0);
  const [first] = range;
  const last = range.at(-1);
  const span =
    first === undefined || last === undefined ? "" : `, ${shortDay(first)} to ${shortDay(last)}`;
  const which =
    busy.length === 0
      ? ""
      : ` (${busy.map((day) => `${longDay(day)} ${String(countOf(day))}`).join(", ")})`;
  return `${label}${span}: ${counted(total)} on ${amount(busy.length, undefined, busy.length === 1 ? "day" : "days")}${which}`;
}

function DayStrip({
  from,
  to,
  days,
  label,
  noun = events,
  more = moreFrom,
  className,
}: {
  /** The first day shown, as an ISO date. */
  readonly from: string;
  /** The last day shown, included. */
  readonly to: string;
  /** The days with a count; a day left out counts none. */
  readonly days: readonly Day[];
  /** What the strip shows, for the accessible name: "Activity on 73001". */
  readonly label: string;
  /** What is counted, one and many: `["event", "events"]` unless set. */
  readonly noun?: readonly [string, string];
  /** From how many a day shows as "more": 3 unless set. */
  readonly more?: number;
  readonly className?: string | undefined;
}): ReactElement {
  const [stripRef, width] = usePlotWidth<HTMLDivElement>();
  const byDay = new Map(days.map((day) => [dayOf(day.date).toString(), day]));
  const range = daysBetween(from, to);
  const counted = (count: number): string =>
    amount(count, undefined, count === 1 ? noun[0] : noun[1]);
  const live = days.some((day) => chosen(day.target)) && targetsFit(width, range.length);
  return (
    <div
      ref={stripRef}
      role={live ? "group" : "img"}
      aria-label={stripName(label, range, byDay, counted)}
      className={cn("flex w-full min-w-0 gap-0.5", live ? "h-8 items-center" : "h-3", className)}
    >
      {range.map((day) => {
        const entry = byDay.get(day.toString());
        const count = entry?.count ?? 0;
        return (
          <Mark
            key={day.toString()}
            target={live ? entry?.target : undefined}
            title={`${longDay(day)}: ${counted(count)}`}
            className={
              live
                ? "flex h-full max-w-10 min-w-1 flex-1 items-center rounded-sm"
                : "flex h-full max-w-4 min-w-1 flex-1 items-center rounded-sm"
            }
          >
            <span className={cellLooks[cellOf(count, more, isWeekend(day))]} />
          </Mark>
        );
      })}
    </div>
  );
}

export { DayStrip, type Day };
