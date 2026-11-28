/* The Hours page's Team tab, a heat grid: a row per person on the roster, a column per working day across the last two
 * working weeks with a gap between the weeks and today marked, each cell the day's hours tinted by how it stands: a
 * full day a quiet green, a short one amber, a missing one red (today and later never red), time off a muted "off", a
 * day to come empty, and, where the time system cannot list someone's hours, their proposal in grey and never red.
 * Each row ends in its total against what the days so far require. Clicking a cell lists that day's entries by work
 * item. The names stay put while the days scroll sideways. */

import { cn } from "@basis/ui";
import type { ReactElement } from "react";

import type { HoursOutput, PersonHoursOutput, RowOutput } from "#api/client.ts";
import { dayLabel, totalsOf } from "#board/hours.ts";
import { DayCell, HoursLegend } from "#components/hours-team-cells.tsx";
import { PersonLink } from "#components/links.tsx";
import { Amount } from "#components/viz/amount.tsx";
import { Meter } from "#components/viz/meter.tsx";

/** Whether a day starts a new week after the one before it, where the grid leaves a gap. */
function weekStarts(dates: readonly string[], index: number): boolean {
  const before = dates[index - 1];
  const date = dates[index];
  return (
    before !== undefined &&
    date !== undefined &&
    Temporal.PlainDate.from(date).dayOfWeek < Temporal.PlainDate.from(before).dayOfWeek
  );
}

function RowTotal({
  person,
  today,
}: {
  readonly person: PersonHoursOutput;
  readonly today: string;
}): ReactElement {
  const known = person.days.every((day) => day.known);
  const totals = totalsOf(person.days, today);
  if (!known) {
    return (
      <span className="text-xs text-muted-foreground tabular-nums">
        <Amount value={totals.proposed} /> h proposed
      </span>
    );
  }
  return (
    <Meter
      value={totals.logged}
      limit={totals.required}
      unit="h"
      label={`${person.person}, logged against the days so far`}
      tone={totals.logged >= totals.required ? "success" : "info"}
      size="xs"
    />
  );
}

function TeamGrid({
  hours,
  byId,
}: {
  readonly hours: HoursOutput;
  readonly byId: ReadonlyMap<number, RowOutput>;
}): ReactElement {
  const { today, dates } = hours;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {hours.othersVisible ? null : (
        <p className="text-sm text-muted-foreground">
          The time system lists only your own hours: the others’ are proposed, in grey, and never
          counted short.
        </p>
      )}
      <div className="min-w-0 overflow-x-auto">
        <table
          aria-label="The team's hours"
          className="border-separate border-spacing-x-0.5 border-spacing-y-0.5 text-sm"
        >
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-10 bg-background pr-3 text-left text-xs font-medium text-muted-foreground"
              >
                Person
              </th>
              {dates.map((date, index) => (
                <th
                  key={date}
                  scope="col"
                  aria-current={date === today ? "date" : undefined}
                  className={cn(
                    "pb-1 text-center text-xs font-normal whitespace-nowrap",
                    weekStarts(dates, index) && "pl-4",
                  )}
                >
                  <span
                    className={
                      date === today
                        ? "rounded-sm bg-foreground px-1 py-0.5 font-medium text-background"
                        : "text-muted-foreground"
                    }
                  >
                    {dayLabel(date)}
                  </span>
                  {date === today ? <span className="sr-only">, today</span> : null}
                </th>
              ))}
              <th scope="col" className="pl-3 text-left text-xs font-medium text-muted-foreground">
                So far
              </th>
            </tr>
          </thead>
          <tbody>
            {hours.people.map((person) => (
              <tr key={person.person}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 bg-background pr-3 text-left font-normal whitespace-nowrap"
                >
                  <PersonLink name={person.person} />
                </th>
                {person.days.map((day, index) => (
                  <td key={day.date} className={weekStarts(dates, index) ? "pl-4" : ""}>
                    <DayCell person={person.person} day={day} today={today} byId={byId} />
                  </td>
                ))}
                <td className="w-40 min-w-32 pl-3">
                  <RowTotal person={person} today={today} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <HoursLegend othersVisible={hours.othersVisible} />
    </div>
  );
}

export { TeamGrid };
