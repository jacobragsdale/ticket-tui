/* The Sprint page's head: a picker of every sprint with its dates (the current one marked) between the previous and
 * next arrows, `[` and `]` from the keyboard; the dates in words; a meter of the working days gone with the days left
 * in words; "Trailing by N" only when behind an even pace; and where to go next with the same sprint: Items as a board
 * or a list, and Team on it. */

import {
  Badge,
  Button,
  ButtonLink,
  ChevronLeftIcon,
  ChevronRightIcon,
  Columns3Icon,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  TableIcon,
  UsersIcon,
  useShortcut,
} from "@basis/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { IterationOutput, SprintOutput } from "#api/client.ts";
import { datesInWords, daysWords, pickerSprints, sprintQuery } from "#board/sprint.ts";
import { Meter } from "#components/viz/meter.tsx";

function Arrow({
  path,
  next,
}: {
  readonly path: string | null;
  readonly next: boolean;
}): ReactElement {
  const label = next ? "Next sprint" : "Previous sprint";
  const icon = next ? <ChevronRightIcon /> : <ChevronLeftIcon />;
  if (path === null) {
    return (
      <Button variant="ghost" size="icon-sm" disabled aria-label={label}>
        {icon}
      </Button>
    );
  }
  return (
    <ButtonLink
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={`${label} (${next ? "]" : "["})`}
      render={<Link to="/sprint" search={{ path }} />}
    >
      {icon}
    </ButtonLink>
  );
}

function Picker({
  sprint,
  iterations,
}: {
  readonly sprint: SprintOutput;
  readonly iterations: readonly IterationOutput[];
}): ReactElement {
  const navigate = useNavigate({ from: "/sprint" });
  const sprints = pickerSprints(sprint, iterations);
  const go = (path: string | null): void => {
    if (path !== null) {
      navigate({ search: { path } }).catch(reportError);
    }
  };
  useShortcut("[", "Previous sprint", () => {
    go(sprint.previous);
  });
  useShortcut("]", "Next sprint", () => {
    go(sprint.next);
  });
  return (
    <div className="flex items-center gap-1">
      <Arrow path={sprint.previous} next={false} />
      <Select
        items={sprints.map((entry) => ({ label: entry.name, value: entry.path }))}
        value={sprint.path}
        onValueChange={(path) => {
          go(typeof path === "string" ? path : null);
        }}
      >
        <SelectTrigger aria-label="Sprint" className="min-w-36">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <div className="contents proportional-nums">
            {sprints.map((entry) => (
              <SelectItem key={entry.path} value={entry.path}>
                <span className="flex w-full items-center gap-3">
                  <span className="font-medium">{entry.name}</span>
                  <span className="text-xs text-muted-foreground">{entry.dates}</span>
                  {entry.current ? <Badge variant="info">current</Badge> : null}
                </span>
              </SelectItem>
            ))}
          </div>
        </SelectContent>
      </Select>
      <Arrow path={sprint.next} next />
    </div>
  );
}

function Days({ sprint }: { readonly sprint: SprintOutput }): ReactElement {
  const gone = sprint.workingDays - sprint.daysLeft;
  return (
    <div className="flex min-w-48 flex-1 items-center gap-3 text-sm">
      {sprint.start === null || sprint.workingDays === 0 ? null : (
        <span className="w-32 shrink-0">
          <Meter
            value={gone}
            limit={sprint.workingDays}
            label="Working days gone"
            unit="days"
            text={false}
            tone="neutral"
          />
        </span>
      )}
      <span className="whitespace-nowrap text-muted-foreground">{daysWords(sprint)}</span>
      {sprint.trailing > 0 ? (
        <Badge
          variant="warning"
          title="Fewer are done than an even pace over the working days would have by now"
        >
          Trailing by {sprint.trailing}
        </Badge>
      ) : null}
    </div>
  );
}

function NextSteps({ sprint }: { readonly sprint: SprintOutput }): ReactElement {
  const query = sprintQuery(sprint.path);
  return (
    <nav aria-label="This sprint elsewhere" className="flex flex-wrap items-center gap-1">
      <ButtonLink
        variant="ghost"
        size="sm"
        render={<Link to="/items" search={{ layout: "board", query }} />}
      >
        <Columns3Icon data-icon="inline-start" />
        Open as board
      </ButtonLink>
      <ButtonLink variant="ghost" size="sm" render={<Link to="/items" search={{ query }} />}>
        <TableIcon data-icon="inline-start" />
        Open as list
      </ButtonLink>
      <ButtonLink
        variant="ghost"
        size="sm"
        render={<Link to="/team" search={{ sprint: sprint.path }} />}
      >
        <UsersIcon data-icon="inline-start" />
        Team board for this sprint
      </ButtonLink>
    </nav>
  );
}

function SprintHeader({
  sprint,
  iterations,
}: {
  readonly sprint: SprintOutput;
  readonly iterations: readonly IterationOutput[];
}): ReactElement {
  return (
    <header className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Picker sprint={sprint} iterations={iterations} />
        <span className="text-sm font-medium whitespace-nowrap">
          {datesInWords(sprint.start, sprint.finish)}
        </span>
        <Days sprint={sprint} />
      </div>
      <NextSteps sprint={sprint} />
    </header>
  );
}

export { SprintHeader };
