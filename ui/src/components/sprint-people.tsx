/* The Sprint page's people, alphabetical as the server lists them and never ranked: each row their name (to their
 * page), their work by state as numbers that each open that list below narrowed to them, a small bar of the same,
 * Remaining Work against the capacity the team's settings hold for the days left (over in the warning tone, quietly
 * "no capacity set" when unknown; a finished sprint has no days left to hold it, so only the hours left), and their days
 * off. Unassigned work is the last row, its name a link to Items' unassigned work in the sprint. */

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { PersonLoadOutput, SprintOutput } from "#api/client.ts";
import { filterQuery } from "#board/filters.ts";
import { personKey, sprintListLabels, sprintQuery, stateLists } from "#board/sprint.ts";
import type { StateList } from "#board/sprint.ts";
import { PersonLink } from "#components/links.tsx";
import { Meter } from "#components/viz/meter.tsx";
import { SegmentBar } from "#components/viz/segment-bar.tsx";
import type { Tone } from "#components/viz/tones.ts";

const stateTones: Readonly<Record<StateList, Tone>> = {
  doing: "info",
  done: "success",
  review: "chart-7",
  todo: "neutral",
};

/** A count that opens its list narrowed to the person; a zero is plain text, as there is nothing behind it. */
function Count({
  sprint,
  load,
  list,
}: {
  readonly sprint: SprintOutput;
  readonly load: PersonLoadOutput;
  readonly list: StateList;
}): ReactElement {
  const count = load[list];
  if (count === 0) {
    return <span className="text-muted-foreground tabular-nums">0</span>;
  }
  const who = load.person ?? "Unassigned";
  return (
    <Link
      to="/sprint"
      search={{ list, path: sprint.path, person: personKey(load.person) }}
      title={`${who}: ${sprintListLabels[list]} ${String(count)}`}
      aria-label={`${who}: ${sprintListLabels[list]} ${String(count)}`}
      className="inline-flex min-h-6 min-w-6 items-center justify-end rounded-sm font-medium tabular-nums underline-offset-2 hover:underline"
    >
      {count}
    </Link>
  );
}

function Load({
  load,
  over,
}: {
  readonly load: PersonLoadOutput;
  /** Whether the sprint has finished, when no capacity is left to set remaining work against. */
  readonly over: boolean;
}): ReactElement {
  if (load.person === null) {
    return <span />;
  }
  if (over) {
    return (
      <span className="text-xs text-muted-foreground">
        <span className="tabular-nums">{load.remaining}</span> h left
      </span>
    );
  }
  if (load.capacity === null) {
    return (
      <span className="text-xs text-muted-foreground">
        <span className="tabular-nums">{load.remaining}</span> h · no capacity set
      </span>
    );
  }
  return (
    <Meter
      value={load.remaining}
      limit={load.capacity}
      label={`${load.person}, remaining against capacity`}
      unit="h"
    />
  );
}

function Who({
  sprint,
  person,
}: {
  readonly sprint: SprintOutput;
  readonly person: string | null;
}): ReactElement {
  if (person !== null) {
    return <PersonLink name={person} />;
  }
  return (
    <Link
      to="/items"
      search={{ query: `${sprintQuery(sprint.path)} ${filterQuery("assignee", null)}` }}
      className="inline-flex min-h-6 items-center text-muted-foreground underline-offset-2 hover:underline"
    >
      Unassigned
    </Link>
  );
}

function SprintPeople({ sprint }: { readonly sprint: SprintOutput }): ReactElement {
  const people = [
    ...sprint.people.filter((load) => load.person !== null),
    ...sprint.people.filter((load) => load.person === null),
  ];
  return (
    <Table aria-label="By person">
      <TableHeader>
        <TableRow>
          <TableHead>Person</TableHead>
          {stateLists.map((list) => (
            <TableHead key={list} variant="numeric">
              {sprintListLabels[list]}
            </TableHead>
          ))}
          <TableHead>Mix</TableHead>
          <TableHead>
            {sprint.capacityKnown && sprint.bucket !== "past"
              ? "Remaining / capacity"
              : "Remaining"}
          </TableHead>
          <TableHead variant="numeric">Days off</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {people.map((load) => (
          <TableRow key={load.person ?? ""}>
            <TableCell>
              <Who sprint={sprint} person={load.person} />
            </TableCell>
            {stateLists.map((list) => (
              <TableCell key={list} variant="numeric">
                <Count sprint={sprint} load={load} list={list} />
              </TableCell>
            ))}
            <TableCell>
              <span className="flex w-24">
                <SegmentBar
                  size="xs"
                  label={`${load.person ?? "Unassigned"} by state`}
                  segments={stateLists.map((list) => ({
                    key: list,
                    label: sprintListLabels[list],
                    tone: stateTones[list],
                    value: load[list],
                  }))}
                />
              </span>
            </TableCell>
            <TableCell>
              <span className="flex w-44">
                <Load load={load} over={sprint.bucket === "past"} />
              </span>
            </TableCell>
            <TableCell variant="numeric">
              {load.daysOff === 0 ? (
                <span className="text-muted-foreground">—</span>
              ) : (
                <span className="tabular-nums">{load.daysOff}</span>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export { SprintPeople };
