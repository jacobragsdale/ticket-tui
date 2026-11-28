/* Sprint: the current sprint, with arrows to the ones either side. The first line says how many working days are left
 * and how far behind an even pace it is; scope separates what was planned from what was added after the start and
 * what was carried in (Carried 2+ is the forgotten-ticket signal for sprints); state counts its work; each person's
 * Remaining Work is set against the capacity the team's settings hold for the days left. Every number opens its list
 * below, which starts on the sprint's work with no activity. The classic sprint board is Items with
 * `iteration:@current`. */

import { Badge, Button, ButtonLink, ChevronLeftIcon, ChevronRightIcon, Page } from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { RowOutput, SprintOutput } from "#api/client.ts";
import { idsOf, sprintListLabels, useSprint } from "#board/sprint.ts";
import type { SprintList } from "#board/sprint.ts";
import { useBoard } from "#board/store.ts";
import { RowTable } from "#components/row-table.tsx";
import { SprintPeople } from "#components/sprint-people.tsx";

const route = getRouteApi("/sprint");

const scopeLists: readonly SprintList[] = [
  "planned",
  "added",
  "carried",
  "carriedTwice",
  "removed",
];
const stateLists: readonly SprintList[] = ["todo", "doing", "review", "done"];
const percent = 100;
const figureRows: readonly (readonly [string, readonly SprintList[]])[] = [
  ["Scope", scopeLists],
  ["State", stateLists],
];

/** A sprint date as the heading writes it: `11-23`, the month and day of `2026-11-23T00:00:00Z`. */
const monthDay = { from: 5, to: 10 } as const;

function dayOf(raw: string | null): string {
  return raw === null ? "" : raw.slice(monthDay.from, monthDay.to);
}

function dates(sprint: SprintOutput): string {
  return sprint.start === null ? "no dates" : `${dayOf(sprint.start)} – ${dayOf(sprint.finish)}`;
}

function Arrow({
  path,
  next,
}: {
  readonly path: string | null;
  readonly next: boolean;
}): ReactElement {
  const label = next ? "Next sprint" : "Previous sprint";
  if (path === null) {
    return (
      <Button variant="ghost" size="sm" disabled aria-label={label}>
        {next ? <ChevronRightIcon /> : <ChevronLeftIcon />}
      </Button>
    );
  }
  return (
    <ButtonLink
      variant="ghost"
      size="sm"
      aria-label={label}
      href={`/sprint?path=${encodeURIComponent(path)}`}
    >
      {next ? <ChevronRightIcon /> : <ChevronLeftIcon />}
    </ButtonLink>
  );
}

function Heading({ sprint }: { readonly sprint: SprintOutput }): ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Arrow path={sprint.previous} next={false} />
      <span className="font-medium">{sprint.name}</span>
      <span className="text-muted-foreground">· {dates(sprint)}</span>
      <span className="text-muted-foreground">· {sprint.daysLeft} working days left</span>
      {sprint.trailing > 0 ? <Badge variant="warning">Trailing by {sprint.trailing}</Badge> : null}
      <Arrow path={sprint.next} next />
    </div>
  );
}

function doneShare(sprint: SprintOutput): string {
  const total = stateLists.reduce((sum, list) => sum + idsOf(sprint, list).length, 0);
  if (total === 0) {
    return "";
  }
  return ` (${String(Math.trunc((sprint.states.done.length * percent) / total))}%)`;
}

function Figure({
  sprint,
  list,
  shown,
  onShow,
}: {
  readonly sprint: SprintOutput;
  readonly list: SprintList;
  readonly shown: SprintList;
  readonly onShow: (list: SprintList) => void;
}): ReactElement {
  const done = list === "done" ? doneShare(sprint) : "";
  return (
    <Button
      variant={list === shown ? "secondary" : "ghost"}
      size="sm"
      onClick={() => {
        onShow(list);
      }}
    >
      {sprintListLabels[list]} <span className="tabular-nums">{idsOf(sprint, list).length}</span>
      {done}
    </Button>
  );
}

function Figures({
  sprint,
  shown,
  onShow,
}: {
  readonly sprint: SprintOutput;
  readonly shown: SprintList;
  readonly onShow: (list: SprintList) => void;
}): ReactElement {
  return (
    <div className="flex flex-col gap-1 text-sm">
      {figureRows.map(([label, lists]) => (
        <div key={label} className="flex flex-wrap items-center gap-1">
          <span className="w-14 text-muted-foreground">{label}</span>
          {lists.map((list) => (
            <Figure key={list} sprint={sprint} list={list} shown={shown} onShow={onShow} />
          ))}
        </div>
      ))}
    </div>
  );
}

function Below({
  sprint,
  shown,
  byId,
  onShow,
}: {
  readonly sprint: SprintOutput;
  readonly shown: SprintList;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly onShow: (list: SprintList) => void;
}): ReactElement {
  const navigate = useNavigate();
  const rows = idsOf(sprint, shown).flatMap((id) => byId.get(id) ?? []);
  const open = (id: number): void => {
    navigate({ params: { id: String(id) }, to: "/items/$id" }).catch(reportError);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-1">
        {(["noActivity", "leftovers"] as const).map((list) => (
          <Figure key={list} sprint={sprint} list={list} shown={shown} onShow={onShow} />
        ))}
      </div>
      <RowTable label={sprintListLabels[shown]} rows={rows} onChoose={open} onOpen={open} />
    </div>
  );
}

function SprintPage(): ReactElement {
  const search = route.useSearch();
  const navigate = useNavigate({ from: "/sprint" });
  const board = useBoard();
  const sprint = useSprint(search.path, board.snapshot?.seq);
  const shown = search.list ?? "noActivity";
  const onShow = (list: SprintList): void => {
    navigate({ search: (before) => ({ ...before, list }) }).catch(reportError);
  };
  return (
    <Page title="Sprint" layout="fill">
      {sprint === undefined ? (
        <p className="text-sm text-muted-foreground">
          No sprint: the team has no current sprint, or none is named.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <Heading sprint={sprint} />
          <Figures sprint={sprint} shown={shown} onShow={onShow} />
          <SprintPeople sprint={sprint} />
          <Below sprint={sprint} shown={shown} byId={board.byId} onShow={onShow} />
        </div>
      )}
    </Page>
  );
}

export { SprintPage };
