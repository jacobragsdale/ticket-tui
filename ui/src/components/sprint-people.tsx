/* The Sprint page's people: one row each, their work by state, Remaining Work against the capacity the team's settings
 * hold for the days left (a bar, amber when remaining is over capacity), and their days off. A name opens their page;
 * unassigned work is the last row. */

import {
  Badge,
  ButtonLink,
  CellBar,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@basis/ui";
import type { ReactElement } from "react";

import type { PersonLoadOutput, SprintOutput } from "#api/client.ts";

function Name({ person }: { readonly person: string | null }): ReactElement {
  if (person === null) {
    return <span className="text-muted-foreground">Unassigned</span>;
  }
  return (
    <ButtonLink variant="link" size="xs" href={`/people/${encodeURIComponent(person)}`}>
      {person}
    </ButtonLink>
  );
}

function Load({
  load,
  max,
}: {
  readonly load: PersonLoadOutput;
  readonly max: number;
}): ReactElement {
  if (load.capacity === null) {
    return <span className="tabular-nums">{load.remaining} h</span>;
  }
  return (
    <span className="flex items-center gap-2">
      <CellBar value={load.remaining} max={max}>
        <span className="tabular-nums">
          {load.remaining} / {load.capacity} h
        </span>
      </CellBar>
      {load.remaining > load.capacity ? <Badge variant="warning">over</Badge> : null}
    </span>
  );
}

function SprintPeople({ sprint }: { readonly sprint: SprintOutput }): ReactElement {
  const max = Math.max(
    1,
    ...sprint.people.map((load) => Math.max(load.remaining, load.capacity ?? 0)),
  );
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Person</TableHead>
          <TableHead>To do</TableHead>
          <TableHead>Doing</TableHead>
          <TableHead>Review</TableHead>
          <TableHead>Done</TableHead>
          <TableHead>{sprint.capacityKnown ? "Remaining / capacity" : "Remaining"}</TableHead>
          <TableHead>Days off</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sprint.people.map((load) => (
          <TableRow key={load.person ?? ""}>
            <TableCell>
              <Name person={load.person} />
            </TableCell>
            <TableCell variant="numeric">{load.todo}</TableCell>
            <TableCell variant="numeric">{load.doing}</TableCell>
            <TableCell variant="numeric">{load.review}</TableCell>
            <TableCell variant="numeric">{load.done}</TableCell>
            <TableCell>
              <Load load={load} max={max} />
            </TableCell>
            <TableCell variant="numeric">{load.daysOff === 0 ? "" : load.daysOff}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export { SprintPeople };
