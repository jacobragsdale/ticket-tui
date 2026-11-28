/* Hours: two tabs over the time interface. My week lists my work items down and the days across, what is logged and,
 * dotted and grey, what the mirror proposes for what a day lacks; a cell's hours are typed in, a proposal accepted by
 * a click, a day or the whole week at once, and yesterday copied to today. Nothing is logged without a click. Team is
 * everyone on the roster across the last two working weeks: a short day amber, a missing one red, and, where the time
 * system cannot list someone's hours, proposed hours in grey and never red. */

import {
  Badge,
  Button,
  Input,
  Page,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { DayHoursOutput, HoursOutput, RowOutput } from "#api/client.ts";
import { dayLabel, useHours, useLogHours } from "#board/hours.ts";
import { useBoard } from "#board/store.ts";
import { TeamGrid } from "#components/team-hours.tsx";

const route = getRouteApi("/hours");
/** The work items a week's grid has a row for: what is logged and what is proposed. */
function tasksOf(days: readonly DayHoursOutput[]): readonly number[] {
  const tasks = new Set<number>();
  for (const day of days) {
    for (const entry of day.entries) {
      tasks.add(entry.task);
    }
    for (const proposal of day.proposed) {
      tasks.add(proposal.task);
    }
  }
  return [...tasks].toSorted((left, right) => left - right);
}

function Cell({
  day,
  task,
}: {
  readonly day: DayHoursOutput;
  readonly task: number;
}): ReactElement {
  const log = useLogHours();
  const logged = day.entries
    .filter((entry) => entry.task === task)
    .reduce((sum, entry) => sum + entry.hours, 0);
  const proposed = day.proposed.find((entry) => entry.task === task)?.hours;
  if (logged === 0 && proposed !== undefined) {
    return (
      <Button
        variant="ghost"
        size="xs"
        title="Proposed: click to log it"
        onClick={() => {
          log({ action: "log", date: day.date, hours: proposed, task });
        }}
      >
        <span className="text-muted-foreground">·{proposed}·</span>
      </Button>
    );
  }
  return (
    <Input
      aria-label={`Hours on ${String(task)}, ${day.date}`}
      size="sm"
      className="w-16"
      defaultValue={logged === 0 ? "" : String(logged)}
      onBlur={(event) => {
        const hours = Number(event.target.value || "0");
        if (!Number.isNaN(hours) && hours !== logged) {
          log({ action: "log", date: day.date, hours, task });
        }
      }}
    />
  );
}

function DayTotal({ day }: { readonly day: DayHoursOutput }): ReactElement {
  const proposed = day.proposed.reduce((sum, entry) => sum + entry.hours, 0);
  if (day.logged >= day.required) {
    return <Badge variant="success">{day.logged} ✓</Badge>;
  }
  return (
    <span className="tabular-nums">
      {day.logged}
      {proposed > 0 ? <span className="text-muted-foreground"> ·+{proposed}·</span> : null}
    </span>
  );
}

function WeekGrid({
  hours,
  byId,
}: {
  readonly hours: HoursOutput;
  readonly byId: ReadonlyMap<number, RowOutput>;
}): ReactElement {
  const log = useLogHours();
  const days = hours.people[0]?.days ?? [];
  const { today } = hours;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            log({ action: "copyYesterday", date: today });
          }}
        >
          Copy yesterday
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            log({ action: "accept", dates: [today] });
          }}
        >
          Accept today
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            log({ action: "accept", dates: days.map((day) => day.date) });
          }}
        >
          Accept week
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Work item</TableHead>
            {days.map((day) => (
              <TableHead key={day.date}>{dayLabel(day.date)}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {tasksOf(days).map((task) => (
            <TableRow key={task}>
              <TableCell>
                <span className="text-muted-foreground tabular-nums">{task}</span>{" "}
                {byId.get(task)?.title ?? ""}
              </TableCell>
              {days.map((day) => (
                <TableCell key={day.date}>
                  <Cell day={day} task={task} />
                </TableCell>
              ))}
            </TableRow>
          ))}
          <TableRow>
            <TableCell>Day total</TableCell>
            {days.map((day) => (
              <TableCell key={day.date}>
                <DayTotal day={day} />
              </TableCell>
            ))}
          </TableRow>
        </TableBody>
      </Table>
    </div>
  );
}

/** The two tabs' figures: my week, and the team's last two working weeks once that tab is open. */
function useHoursPage(tab: "week" | "team"): {
  readonly shown: HoursOutput | undefined;
  readonly byId: ReadonlyMap<number, RowOutput>;
} {
  const board = useBoard();
  const seq = board.snapshot?.seq;
  const mine = useHours("me", "week", seq);
  const team = useHours("team", "fortnight", tab === "team" ? seq : undefined);
  return { byId: board.byId, shown: tab === "team" ? team : mine };
}

function Grid({
  tab,
  shown,
  byId,
}: {
  readonly tab: "week" | "team";
  readonly shown: HoursOutput;
  readonly byId: ReadonlyMap<number, RowOutput>;
}): ReactElement {
  return tab === "team" ? <TeamGrid hours={shown} /> : <WeekGrid hours={shown} byId={byId} />;
}

function HoursPage(): ReactElement {
  const search = route.useSearch();
  const navigate = useNavigate({ from: "/hours" });
  const tab = search.tab ?? "week";
  const { shown, byId } = useHoursPage(tab);
  return (
    <Page title="Hours" layout="fill">
      <Tabs
        value={tab}
        onValueChange={(value) => {
          navigate({ search: { tab: value === "team" ? "team" : undefined } }).catch(reportError);
        }}
      >
        <TabsList>
          <TabsTrigger value="week">My week</TabsTrigger>
          <TabsTrigger value="team">Team</TabsTrigger>
        </TabsList>
      </Tabs>
      {shown?.configured === false ? (
        <p className="text-sm text-muted-foreground">
          No time system is set up: give config.toml a [timelog] table, in the shape team-skills’
          team.toml uses.
        </p>
      ) : null}
      {shown?.error === null || shown?.error === undefined ? null : (
        <p className="text-sm text-destructive">The time system could not be read: {shown.error}</p>
      )}
      {shown === undefined ? null : <Grid tab={tab} shown={shown} byId={byId} />}
    </Page>
  );
}

export { HoursPage };
