/* A person's week of hours: what they logged each working day against the day's required hours, a dashed line, once a
 * time system is set up. Where the time system cannot list their hours, the columns are what the mirror proposes. Each
 * day opens Hours. */

import type { ReactElement } from "react";

import type { HoursOutput } from "#api/client.ts";
import { dayLabel } from "#board/hours.ts";
import { ColumnChart } from "#components/viz/column-chart.tsx";

function PersonWeek({
  hours,
  me,
}: {
  readonly hours: HoursOutput;
  readonly me: boolean;
}): ReactElement {
  const days = hours.people[0]?.days ?? [];
  const known = days.every((day) => day.known);
  const link = me
    ? { to: "/hours" as const }
    : { search: { tab: "team" as const }, to: "/hours" as const };
  return (
    <div className="flex flex-col gap-2">
      <ColumnChart
        label={known ? "Hours logged each day this week" : "Hours proposed each day this week"}
        className="h-40"
        unit="h"
        series={[
          {
            key: "logged",
            label: known ? "Logged" : "Proposed",
            tone: known ? "chart-1" : "neutral",
          },
        ]}
        reference={{ label: "Required", value: hours.dayHours }}
        columns={days.map((day) => ({
          key: day.date,
          label: dayLabel(day.date),
          target: { link },
          values: [
            day.known ? day.logged : day.proposed.reduce((sum, entry) => sum + entry.hours, 0),
          ],
        }))}
      />
      {known ? null : (
        <p className="text-xs text-muted-foreground">
          The time system does not list their hours: these are the hours the mirror proposes.
        </p>
      )}
    </div>
  );
}

export { PersonWeek };
