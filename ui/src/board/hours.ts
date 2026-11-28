/* Hours, as the server reads them through the time interface: by person and day, required, logged and proposed. A
 * log, an accepted proposal or a copied day asks again at once. Beside the reads, what the Hours page and Today make of
 * a day: how a team grid's cell reads (full, short, missing, off, proposed or not yet due), a week's work items and
 * totals, and the weeks either side of one, for the page's arrows. */

import { useQueryClient } from "@tanstack/react-query";

import { getHours, logHours } from "#api/client.ts";
import type { DayHoursOutput, GetHoursParams, HoursAction, HoursOutput } from "#api/client.ts";
import { useSeqQuery } from "#board/seq-query.ts";

/** The request for one person's hours: this week, the last two working weeks, or the Monday to Friday from `from`. */
function hoursParams(person: string, span: "week" | "fortnight", from?: string): GetHoursParams {
  if (from === undefined) {
    return { person, range: span };
  }
  return { from, person, to: Temporal.PlainDate.from(from).add({ days: 4 }).toString() };
}

/** One person's hours (`me`, `team`, or a name) over this week or the last two working weeks, or over the week from
 * the Monday `from` when given. */
function useHours(
  person: string,
  span: "week" | "fortnight",
  seq: number | undefined,
  from?: string,
): HoursOutput | undefined {
  const params = hoursParams(person, span, from);
  return useSeqQuery(
    ["hours", person, span, from ?? ""],
    seq,
    async () => getHours(params).then((response) => response.data),
    // Another week of the same person's hours keeps the week before on the page while it loads.
    { staleTime: 30_000, varying: 1 },
  ).data;
}

function useLogHours(): (action: HoursAction) => void {
  const client = useQueryClient();
  return (action) => {
    logHours(action)
      .then(async () => client.invalidateQueries({ queryKey: ["hours"] }))
      .catch(reportError);
  };
}

const weekdayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** A day as a column heading: `Tue 24`; text that is no date as it is. */
function dayLabel(date: string): string {
  try {
    const day = Temporal.PlainDate.from(date);
    return `${weekdayNames[day.dayOfWeek - 1] ?? ""} ${String(day.day)}`;
  } catch {
    return date;
  }
}

/** The Monday of the week holding `date`. */
function mondayOf(date: string): string {
  const day = Temporal.PlainDate.from(date);
  return day.subtract({ days: day.dayOfWeek - 1 }).toString();
}

/** The Monday a week before or after the week starting `monday`. */
function weekAfter(monday: string, weeks: number): string {
  return Temporal.PlainDate.from(monday).add({ weeks }).toString();
}

/** How a team grid's cell reads. `full`: logged what the day requires. `short`: some logged, less than required, on a
 * day gone by or today (amber). `missing`: nothing logged on a working day gone by (red). `off`: time off, nothing
 * required. `none`: nothing due yet, a day to come or today with nothing logged, or a weekend. `proposed`: the time
 * system cannot list this person's hours, so their proposal shows in grey, never red. */
type CellStatus = "full" | "short" | "missing" | "off" | "none" | "proposed";

function cellStatus(day: DayHoursOutput, today: string): CellStatus {
  if (!day.known) {
    return "proposed";
  }
  if (day.required === 0) {
    return day.off ? "off" : "none";
  }
  if (day.logged >= day.required) {
    return "full";
  }
  if (day.date > today || day.logged === 0) {
    // Nothing is due on a day to come, and nothing logged is missing only once the day has gone by.
    return day.date < today ? "missing" : "none";
  }
  return "short";
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** What a day's proposals add up to. */
function proposedOn(day: DayHoursOutput): number {
  return sum(day.proposed.map((entry) => entry.hours));
}

/** One work item's hours on one day: what is logged, and what is proposed for it. */
function taskHours(
  day: DayHoursOutput,
  task: number,
): { readonly logged: number; readonly proposed: number | undefined } {
  return {
    logged: sum(day.entries.filter((entry) => entry.task === task).map((entry) => entry.hours)),
    proposed: day.proposed.find((entry) => entry.task === task)?.hours,
  };
}

/** The work items a week's grid has a row for, logged or proposed, by id; the time-off task last. */
function tasksOf(days: readonly DayHoursOutput[], timeOff: number | null): readonly number[] {
  const tasks = new Set<number>();
  for (const day of days) {
    for (const entry of day.entries) {
      tasks.add(entry.task);
    }
    for (const proposal of day.proposed) {
      tasks.add(proposal.task);
    }
  }
  return [...tasks].toSorted(
    (left, right) => Number(left === timeOff) - Number(right === timeOff) || left - right,
  );
}

/** A run of days' totals: logged, proposed, and required, with required counted only for the days before `before`
 * when given, so a fortnight's row is not short for today or the days still to come. */
function totalsOf(
  days: readonly DayHoursOutput[],
  before?: string,
): { readonly logged: number; readonly proposed: number; readonly required: number } {
  return {
    logged: sum(days.map((day) => day.logged)),
    proposed: sum(days.map((day) => proposedOn(day))),
    required: sum(
      days.filter((day) => before === undefined || day.date < before).map((day) => day.required),
    ),
  };
}

/** The working day before `date` that a copy of yesterday takes its entries from, among the days shown. */
function dayBefore(days: readonly DayHoursOutput[], date: string): DayHoursOutput | undefined {
  return days.findLast((day) => day.date < date && day.required > 0);
}

export {
  cellStatus,
  dayBefore,
  dayLabel,
  hoursParams,
  mondayOf,
  proposedOn,
  taskHours,
  tasksOf,
  totalsOf,
  useHours,
  useLogHours,
  weekAfter,
  type CellStatus,
};
