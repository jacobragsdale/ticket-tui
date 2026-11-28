/* Team: one row per person, the developers and me, the whole team on one screen. The columns are workflow stages,
 * the same in every area: To do, Doing, In review (in progress with a pull request open), and Done in the last three
 * days. Blocked work stays in Doing, in an on-hold strip at its foot. Each row's header says how much the person has in
 * progress against the soft limit (coloured past it, never enforced), how much of it has gone quiet, and their hours
 * once the time interface is set up. A person with nothing in progress is shown, not hidden. Dragging a card across
 * columns changes its state, across rows its assignee. */

import {
  Badge,
  Board,
  ButtonLink,
  Checkbox,
  Label,
  NativeSelect,
  NativeSelectOption,
  Page,
} from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { RowOutput, SnapshotOutput } from "#api/client.ts";
import { useItemActions } from "#board/item-actions.ts";
import type { ItemActions } from "#board/item-actions.ts";
import type { TeamSearch } from "#board/search.ts";
import { stateFor } from "#board/moves.ts";
import { columnOf, faded, workflow } from "#board/rows.ts";
import { useBoard } from "#board/store.ts";
import { TeamInsights } from "#components/team-insights.tsx";
import { TicketCard } from "#components/ticket-card.tsx";

const route = getRouteApi("/team");
const doneShownFor = 3;
const dayMs = 86_400_000;

interface Card {
  readonly id: string;
  readonly column: string;
  readonly lane: string;
  readonly section?: string;
  readonly row: RowOutput;
}

/** Whether a row is on the board: open, or finished in the last three days. */
function shown(row: RowOutput, hideDone: boolean): boolean {
  if (row.category === "Removed") {
    return false;
  }
  if (row.category === "Completed") {
    return !hideDone && Date.now() - Date.parse(row.changedAt) < doneShownFor * dayMs;
  }
  return true;
}

function sprintOf(snapshot: SnapshotOutput, sprint: string): string | undefined {
  if (sprint === "all") {
    return undefined;
  }
  return sprint === ""
    ? snapshot.iterations.find((iteration) => iteration.bucket === "current")?.path
    : sprint;
}

function cardsOf(
  snapshot: SnapshotOutput,
  sprint: string | undefined,
  hideDone: boolean,
): readonly Card[] {
  const people = new Set(snapshot.roster);
  return snapshot.rows
    .filter((row) => row.assignee !== null && people.has(row.assignee))
    .filter(
      (row) => sprint === undefined || row.iteration === sprint || row.category === "InProgress",
    )
    .filter((row) => shown(row, hideDone))
    .flatMap((row) => {
      const column = columnOf(row);
      if (column === undefined || row.assignee === null) {
        return [];
      }
      const held = column === "doing" && row.blocked;
      return [
        {
          column,
          id: String(row.id),
          lane: row.assignee,
          row,
          ...(held ? { section: "On hold" } : {}),
        },
      ];
    })
    .toSorted(
      (left, right) => Number(left.section !== undefined) - Number(right.section !== undefined),
    );
}

function LaneHeader({
  name,
  cards,
  limit,
}: {
  readonly name: string;
  readonly cards: readonly Card[];
  readonly limit: number;
}): ReactElement {
  const mine = cards.filter((card) => card.lane === name);
  const doing = mine.filter((card) => card.column === "doing" || card.column === "review").length;
  const quiet = mine.filter((card) => faded(card.row)).length;
  return (
    <span className="flex flex-col gap-1">
      <ButtonLink variant="link" size="xs" href={`/people/${encodeURIComponent(name)}`}>
        {name}
      </ButtonLink>
      <Badge variant={doing > limit ? "warning" : "outline"}>
        WIP {doing}/{limit}
        {doing > limit ? " !" : ""}
      </Badge>
      {quiet > 0 ? <span className="text-xs text-warning">{quiet} quiet</span> : null}
      <span className="text-xs text-muted-foreground">hours —</span>
    </span>
  );
}

function Controls({
  snapshot,
  sprint,
  hideDone,
  hideEmpty,
  insights,
}: {
  readonly snapshot: SnapshotOutput;
  readonly sprint: string;
  readonly hideDone: boolean;
  readonly hideEmpty: boolean;
  readonly insights: boolean;
}): ReactElement {
  const navigate = useNavigate({ from: "/team" });
  return (
    <div className="flex flex-wrap items-center gap-3">
      <NativeSelect
        aria-label="Sprint"
        size="sm"
        value={sprint}
        onChange={(event) => {
          navigate({ search: (before) => ({ ...before, sprint: event.target.value }) }).catch(
            reportError,
          );
        }}
      >
        <NativeSelectOption value="">Current sprint</NativeSelectOption>
        <NativeSelectOption value="all">Every sprint</NativeSelectOption>
        {snapshot.iterations
          .filter((iteration) => iteration.bucket !== "backlog" && iteration.bucket !== null)
          .map((iteration) => (
            <NativeSelectOption key={iteration.path} value={iteration.path}>
              {iteration.name}
            </NativeSelectOption>
          ))}
      </NativeSelect>
      <span className="flex items-center gap-2 text-sm">
        <Label>
          <Checkbox
            checked={insights}
            onCheckedChange={(checked) => {
              navigate({ search: (before) => ({ ...before, insights: checked }) }).catch(
                reportError,
              );
            }}
          />
          Insights
        </Label>
      </span>
      <span className="flex items-center gap-2 text-sm">
        <Label>
          <Checkbox
            checked={hideDone}
            onCheckedChange={(checked) => {
              navigate({ search: (before) => ({ ...before, hideDone: checked }) }).catch(
                reportError,
              );
            }}
          />
          Hide done
        </Label>
      </span>
      <span className="flex items-center gap-2 text-sm">
        <Label>
          <Checkbox
            checked={hideEmpty}
            onCheckedChange={(checked) => {
              navigate({ search: (before) => ({ ...before, hideEmpty: checked }) }).catch(
                reportError,
              );
            }}
          />
          Hide empty people
        </Label>
      </span>
    </div>
  );
}

/** The page's state: the address's choices, the rows, the chosen card and what acts on it. */
function useTeam(): {
  readonly search: TeamSearch;
  readonly snapshot: SnapshotOutput | undefined;
  readonly actions: ItemActions;
} {
  const search: TeamSearch = route.useSearch();
  const board = useBoard();
  const chosen = search.sel === undefined ? undefined : board.byId.get(search.sel);
  const actions = useItemActions(board.snapshot, chosen === undefined ? [] : [chosen]);
  return { actions, search, snapshot: board.snapshot };
}

function TeamPage(): ReactElement {
  const { search, snapshot, actions } = useTeam();
  const navigate = useNavigate({ from: "/team" });
  if (snapshot === undefined) {
    return <Page title="Team">{null}</Page>;
  }
  const cards = cardsOf(
    snapshot,
    sprintOf(snapshot, search.sprint ?? ""),
    search.hideDone ?? false,
  );
  const people = snapshot.roster.filter(
    (name) => !(search.hideEmpty ?? false) || cards.some((card) => card.lane === name),
  );
  return (
    <Page
      title="Team"
      layout="fill"
      actions={
        <Controls
          snapshot={snapshot}
          sprint={search.sprint ?? ""}
          hideDone={search.hideDone ?? false}
          hideEmpty={search.hideEmpty ?? false}
          insights={search.insights ?? false}
        />
      }
    >
      {actions.dialog}
      <TeamInsights shown={search.insights ?? false} />
      <Board
        aria-label="Team"
        className="flex-1"
        columns={workflow.map((column) => ({
          aside: cards.filter((card) => card.column === column.id).length,
          id: column.id,
          title: column.id === "done" ? `Done (${String(doneShownFor)}d)` : column.title,
        }))}
        lanes={people.map((name) => ({
          header: <LaneHeader name={name} cards={cards} limit={snapshot.settings.wipLimit} />,
          id: name,
          title: name,
        }))}
        items={cards}
        cardLabel={(card) => `${String(card.row.id)} ${card.row.title}`}
        renderCard={(card) => <TicketCard row={card.row} showAssignee={false} />}
        selected={search.sel === undefined ? undefined : String(search.sel)}
        empty={(column) => (column.id === "doing" ? "Nothing in progress" : "")}
        onSelect={(card) => {
          navigate({ replace: true, search: (before) => ({ ...before, sel: card.row.id }) }).catch(
            reportError,
          );
        }}
        onOpen={(card) => {
          navigate({ params: { id: String(card.row.id) }, to: "/items/$id" }).catch(reportError);
        }}
        canMove={(card, to) =>
          to.column === card.column
            ? to.lane !== card.lane
            : stateFor(snapshot, card.row, to.column) !== undefined && to.lane === card.lane
        }
        onMove={(card, to) => {
          if (to.column === card.column) {
            actions.edit([card.row.id], "assignee", to.lane ?? null);
          } else {
            actions.edit([card.row.id], "state", stateFor(snapshot, card.row, to.column) ?? null);
          }
        }}
      />
    </Page>
  );
}

export { TeamPage };
