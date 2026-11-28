/* Hours: two tabs over the time interface. My week is the grid of my work items down and the days across, what is
 * logged and, dotted and grey, what the mirror proposes for what a day lacks; a cell's hours are typed in, a proposal
 * accepted by a click, a day or the whole week at once, and yesterday copied to today. Over it, the week's total and
 * its days as a chart; the arrows step a week back or forward, the week in the address. Team is everyone on the
 * roster across the last two working weeks as a heat grid: a short day amber, a missing one red, and, where the time
 * system cannot list someone's hours, proposed hours in grey and never red. Nothing is logged without a click. */

import {
  Button,
  ButtonGroup,
  ChevronLeftIcon,
  ChevronRightIcon,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Page,
  Tabs,
  TabsList,
  TabsTrigger,
  defaultZone,
} from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { HoursOutput, RowOutput } from "#api/client.ts";
import { mondayOf, useHours, weekAfter } from "#board/hours.ts";
import { useBoard } from "#board/store.ts";
import { WeekActions, WeekSummary } from "#components/hours-summary.tsx";
import { WeekGrid } from "#components/hours-week.tsx";
import { TeamGrid } from "#components/team-hours.tsx";
import { shortDay } from "#components/viz/scale.ts";

const route = getRouteApi("/hours");

/** The week from `monday` in words: `23–27 Nov`, or `30 Nov – 4 Dec` across a month. */
function weekWords(monday: string): string {
  const first = Temporal.PlainDate.from(monday);
  const last = first.add({ days: 4 });
  return first.month === last.month
    ? `${String(first.day)}–${shortDay(last)}`
    : `${shortDay(first)} – ${shortDay(last)}`;
}

/** The week arrows: a week back, a week on (never past this one), and back to this week. */
function WeekPicker({
  shown,
  current,
}: {
  readonly shown: string;
  readonly current: string;
}): ReactElement {
  const navigate = useNavigate({ from: "/hours" });
  const go = (monday: string): void => {
    navigate({ search: { from: monday === current ? undefined : monday } }).catch(reportError);
  };
  return (
    <div className="flex items-center gap-2">
      <ButtonGroup aria-label="Week">
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="The week before"
          title="The week before"
          onClick={() => {
            go(weekAfter(shown, -1));
          }}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="The week after"
          title="The week after"
          disabled={shown >= current}
          onClick={() => {
            go(weekAfter(shown, 1));
          }}
        >
          <ChevronRightIcon />
        </Button>
      </ButtonGroup>
      <span className="text-sm font-medium whitespace-nowrap tabular-nums">{weekWords(shown)}</span>
      {shown === current ? (
        <span className="text-xs text-muted-foreground">this week</span>
      ) : (
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            go(current);
          }}
        >
          This week
        </Button>
      )}
    </div>
  );
}

function NoTimeSystem(): ReactElement {
  return (
    <Empty variant="outline">
      <EmptyHeader>
        <EmptyTitle>No time system is set up</EmptyTitle>
        <EmptyDescription>
          Give config.toml a [timelog] table, in the shape team-skills’ team.toml uses, and hours
          logged and proposed show here.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function MyWeek({
  hours,
  byId,
  current,
}: {
  readonly hours: HoursOutput;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly current: string;
}): ReactElement {
  const shown = hours.dates[0] ?? current;
  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <WeekPicker shown={mondayOf(shown)} current={current} />
        <WeekActions hours={hours} />
      </div>
      <WeekSummary hours={hours} />
      <WeekGrid hours={hours} byId={byId} />
    </div>
  );
}

/** The two tabs' figures: my week (the one in the address, else this one), and the team's last two working weeks once
 * that tab is open. */
function useHoursPage(
  tab: "week" | "team",
  from: string | undefined,
): {
  readonly mine: HoursOutput | undefined;
  readonly team: HoursOutput | undefined;
  readonly current: string;
  readonly byId: ReadonlyMap<number, RowOutput>;
} {
  const board = useBoard();
  const seq = board.snapshot?.seq;
  const thisWeek = useHours("me", "week", seq);
  const current = mondayOf(thisWeek?.today ?? Temporal.Now.plainDateISO(defaultZone).toString());
  const other = useHours("me", "week", from === undefined ? undefined : seq, from);
  const team = useHours("team", "fortnight", tab === "team" ? seq : undefined);
  return {
    byId: board.byId,
    current,
    mine: from === undefined || from === current ? thisWeek : other,
    team,
  };
}

function TabBody({
  tab,
  shown,
  byId,
  current,
}: {
  readonly tab: "week" | "team";
  readonly shown: HoursOutput | undefined;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly current: string;
}): ReactElement | null {
  if (shown === undefined) {
    return null;
  }
  if (!shown.configured) {
    return <NoTimeSystem />;
  }
  return (
    <>
      {shown.error === null ? null : (
        <p className="text-sm text-destructive">The time system could not be read: {shown.error}</p>
      )}
      {tab === "team" ? (
        <TeamGrid hours={shown} byId={byId} />
      ) : (
        <MyWeek hours={shown} byId={byId} current={current} />
      )}
    </>
  );
}

function HoursPage(): ReactElement {
  const search = route.useSearch();
  const navigate = useNavigate({ from: "/hours" });
  const tab = search.tab ?? "week";
  const { mine, team, current, byId } = useHoursPage(tab, search.from);
  return (
    <Page title="Hours" layout="fill">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-auto pb-4">
        <Tabs
          value={tab}
          onValueChange={(value) => {
            navigate({
              search: value === "team" ? { tab: "team" } : { from: search.from },
            }).catch(reportError);
          }}
        >
          <TabsList>
            <TabsTrigger value="week">My week</TabsTrigger>
            <TabsTrigger value="team">Team</TabsTrigger>
          </TabsList>
        </Tabs>
        <TabBody tab={tab} shown={tab === "team" ? team : mine} byId={byId} current={current} />
      </div>
    </Page>
  );
}

export { HoursPage };
