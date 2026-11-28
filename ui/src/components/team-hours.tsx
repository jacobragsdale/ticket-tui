/* The Hours page's Team tab: everyone on the roster across the last two working weeks, a short day amber and a
 * missing one red, and, where the time system cannot list someone's hours, proposed hours in grey and never red. */

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@basis/ui";
import type { ReactElement } from "react";

import type { DayHoursOutput, HoursOutput } from "#api/client.ts";
import { dayLabel } from "#board/hours.ts";
import { PersonLink } from "#components/links.tsx";

const cellLooks = {
  full: "tabular-nums",
  missing: "tabular-nums text-destructive",
  none: "tabular-nums text-muted-foreground",
  proposed: "tabular-nums text-muted-foreground",
  short: "tabular-nums text-warning",
} as const;

/** How a team grid's cell reads: full, short (amber), missing (red), proposed (grey), or not yet due. */
function cellLook(day: DayHoursOutput, today: string): keyof typeof cellLooks {
  if (!day.known) {
    return "proposed";
  }
  if (day.required === 0 || day.logged >= day.required) {
    return day.required === 0 ? "none" : "full";
  }
  if (day.date >= today) {
    return day.logged === 0 ? "none" : "short";
  }
  return day.logged === 0 ? "missing" : "short";
}

function TeamGrid({ hours }: { readonly hours: HoursOutput }): ReactElement {
  const { today } = hours;
  return (
    <div className="flex flex-col gap-2">
      {hours.othersVisible ? null : (
        <p className="text-sm text-muted-foreground">
          The time system lists only your own hours: the others’ are proposed, in grey, and never
          counted short.
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Person</TableHead>
            {hours.dates.map((date) => (
              <TableHead key={date}>{dayLabel(date)}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {hours.people.map((person) => (
            <TableRow key={person.person}>
              <TableCell>
                <PersonLink name={person.person} />
              </TableCell>
              {person.days.map((day) => {
                const proposed = day.proposed.reduce((sum, entry) => sum + entry.hours, 0);
                return (
                  <TableCell
                    key={day.date}
                    title={day.entries
                      .map((entry) => `${String(entry.task)}: ${String(entry.hours)}h`)
                      .join("\n")}
                  >
                    <span className={cellLooks[cellLook(day, today)]}>
                      {day.known ? day.logged : `·${String(proposed)}·`}
                    </span>
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export { TeamGrid };
