/* What sits over My week's grid: the week's total against what it requires, the days as columns (logged, with what is
 * proposed stacked on it in grey, against the 8-hour day), and the three actions, each saying in its title what it
 * will log: copy the working day before onto today, accept today's proposals, accept the week's. */

import { Button, ButtonGroup, Card, CardContent } from "@basis/ui";
import type { ReactElement } from "react";

import type { HoursOutput } from "#api/client.ts";
import { dayBefore, dayLabel, proposedOn, totalsOf, useLogHours } from "#board/hours.ts";
import { Amount } from "#components/viz/amount.tsx";
import { ColumnChart } from "#components/viz/column-chart.tsx";
import { Meter } from "#components/viz/meter.tsx";
import { amount } from "#components/viz/text.ts";

function WeekTotal({ hours }: { readonly hours: HoursOutput }): ReactElement {
  const days = hours.people[0]?.days ?? [];
  const totals = totalsOf(days);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="text-xs font-medium text-muted-foreground">Week</span>
      <span className="text-2xl leading-tight font-semibold tracking-tight">
        <Amount value={totals.logged} />{" "}
        <span className="text-base font-normal text-muted-foreground">
          of <Amount value={totals.required} /> h
        </span>
      </span>
      <Meter
        value={totals.logged}
        limit={totals.required}
        unit="h"
        label="The week's hours against what it requires"
        tone={totals.logged >= totals.required ? "success" : "info"}
        text={false}
      />
      <span className="text-xs text-muted-foreground">
        {totals.proposed > 0 ? (
          <>
            <Amount value={totals.proposed} /> h proposed, not logged
          </>
        ) : (
          "nothing proposed"
        )}
      </span>
    </div>
  );
}

function DayChart({ hours }: { readonly hours: HoursOutput }): ReactElement {
  const days = hours.people[0]?.days ?? [];
  return (
    <ColumnChart
      className="h-36 min-w-0"
      label="Hours by day"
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
        values: [day.logged, proposedOn(day)],
      }))}
    />
  );
}

function WeekSummary({ hours }: { readonly hours: HoursOutput }): ReactElement {
  return (
    <Card size="sm">
      <CardContent>
        <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-3">
          <WeekTotal hours={hours} />
          <div className="min-w-0 @2xl:col-span-2">
            <DayChart hours={hours} />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/** What each action would log, for its title, and whether it has anything to do. */
function actionsOf(hours: HoursOutput): {
  readonly copy: string;
  /** Whether the day before is shown with nothing logged, so there is nothing to copy. On a Monday it is last
   * Friday, which the week does not show and the server copies all the same. */
  readonly copyEmpty: boolean;
  readonly today: { readonly title: string; readonly hours: number };
  readonly week: { readonly title: string; readonly hours: number };
  readonly todayShown: boolean;
} {
  const days = hours.people[0]?.days ?? [];
  const day = days.find((entry) => entry.date === hours.today);
  const before = dayBefore(days, hours.today);
  const todayHours = day === undefined ? 0 : proposedOn(day);
  const weekHours = days.reduce((total, entry) => total + proposedOn(entry), 0);
  return {
    copy:
      before === undefined
        ? "Log the working day before's entries on today"
        : `Log ${dayLabel(before.date)}'s ${before.entries.length === 1 ? "one entry" : `${String(before.entries.length)} entries`}, ${amount(before.logged, undefined, "h")}, on today`,
    copyEmpty: before !== undefined && before.entries.length === 0,
    today: {
      hours: todayHours,
      title:
        todayHours > 0
          ? `Log today's proposals: ${amount(todayHours, undefined, "h")} on ${(day?.proposed.length ?? 0) === 1 ? "one item" : `${String(day?.proposed.length ?? 0)} items`}`
          : "Nothing is proposed for today",
    },
    todayShown: day !== undefined,
    week: {
      hours: weekHours,
      title:
        weekHours > 0
          ? `Log every proposal of the week shown: ${amount(weekHours, undefined, "h")}`
          : "Nothing is proposed for the week shown",
    },
  };
}

function WeekActions({ hours }: { readonly hours: HoursOutput }): ReactElement {
  const log = useLogHours();
  const shown = actionsOf(hours);
  const days = hours.people[0]?.days ?? [];
  return (
    <ButtonGroup aria-label="Log hours">
      {shown.todayShown ? (
        <>
          <Button
            variant="outline"
            size="sm"
            title={shown.copyEmpty ? "Nothing was logged the working day before" : shown.copy}
            disabled={shown.copyEmpty}
            onClick={() => {
              log({ action: "copyYesterday", date: hours.today });
            }}
          >
            Copy yesterday
          </Button>
          <Button
            variant="outline"
            size="sm"
            title={shown.today.title}
            disabled={shown.today.hours === 0}
            onClick={() => {
              log({ action: "accept", dates: [hours.today] });
            }}
          >
            Accept today
          </Button>
        </>
      ) : null}
      <Button
        variant="outline"
        size="sm"
        title={shown.week.title}
        disabled={shown.week.hours === 0}
        onClick={() => {
          log({ action: "accept", dates: days.map((day) => day.date) });
        }}
      >
        Accept week
      </Button>
    </ButtonGroup>
  );
}

export { WeekActions, WeekSummary };
