/* Today's strip for the week so far: my hours by day, logged with what is proposed stacked on it, against the hours a
 * day requires, each day opening My week; and how much of my work finished this week, opening that list in Items. The
 * hours are left out when no time system is set up. */

import { Card, CardContent, CardHeader, CardTitle, Num, defaultZone } from "@basis/ui";
import type { ReactElement } from "react";

import type { HoursOutput, SnapshotOutput } from "#api/client.ts";
import { dayLabel, mondayOf, proposedOn } from "#board/hours.ts";
import { itemsSearch } from "#board/filters.ts";
import { finishedSince } from "#board/today-sections.ts";
import { ColumnChart } from "#components/viz/column-chart.tsx";
import { Mark } from "#components/viz/mark.tsx";

function WeekHours({ hours }: { readonly hours: HoursOutput }): ReactElement {
  const days = hours.people[0]?.days ?? [];
  return (
    <ColumnChart
      className="h-32"
      label="My hours this week"
      unit="h"
      stacked
      reference={{ label: "Day", value: hours.dayHours }}
      series={[
        { key: "logged", label: "Logged", tone: "info" },
        { key: "proposed", label: "Proposed", tone: "neutral" },
      ]}
      columns={days.map((day) => ({
        key: day.date,
        label: dayLabel(day.date),
        target: { link: { to: "/hours" } },
        values: [day.logged, proposedOn(day)],
      }))}
    />
  );
}

function TodayWeek({
  snapshot,
  hours,
}: {
  readonly snapshot: SnapshotOutput;
  readonly hours: HoursOutput | undefined;
}): ReactElement {
  const monday = mondayOf(hours?.today ?? Temporal.Now.plainDateISO(defaultZone).toString());
  const finished = finishedSince(snapshot, monday);
  return (
    <section aria-label="This week" className="flex min-w-0">
      <Card size="sm" className="w-full">
        <CardHeader>
          <CardTitle>
            <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              This week
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-3">
            <Mark
              named
              target={{ link: { search: itemsSearch(finished.query, true), to: "/items" } }}
              title="Open what you finished this week in Items"
              className="flex min-h-8 items-baseline gap-2 rounded-sm text-sm hover:underline"
            >
              <span className="text-2xl font-semibold tracking-tight">
                <Num value={finished.count} decimals={0} />
              </span>
              <span className="text-muted-foreground">finished since Monday</span>
            </Mark>
            {hours?.configured === true ? <WeekHours hours={hours} /> : null}
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

export { TodayWeek };
