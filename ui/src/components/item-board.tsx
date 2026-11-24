/* The board layout of a list of work items: a column for each workflow stage, To do, Doing, In review and Done, and a
 * lane for each group when the page groups, such as one per person. Read only until edits come in phase 2. */

import { Board } from "@basis/ui";
import type { ReactElement } from "react";

import type { Field, RowOutput, SnapshotOutput } from "#api/client.ts";
import { columnOf, grouped, workflow } from "#board/rows.ts";
import type { Grouping } from "#board/rows.ts";
import { TicketCard } from "#components/ticket-card.tsx";

interface Card {
  readonly id: string;
  readonly column: string;
  readonly lane: string | undefined;
  readonly row: RowOutput;
}

interface ItemBoardProps {
  readonly snapshot: SnapshotOutput;
  readonly edit: (ids: readonly number[], field: Field, value: string | null) => void;
  readonly rows: readonly RowOutput[];
  readonly grouping: Grouping;
  readonly selected: number | undefined;
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
}

function cardsOf(rows: readonly RowOutput[], lane?: string): readonly Card[] {
  return rows.flatMap((row) => {
    const column = columnOf(row);
    return column === undefined ? [] : [{ column, id: String(row.id), lane, row }];
  });
}

/** The state a card dropped in a column takes: the first state of its type in that column's category. In review is
 * not a state, so nothing is dropped there. */
function stateFor(snapshot: SnapshotOutput, row: RowOutput, column: string): string | undefined {
  const categories: Readonly<Record<string, readonly string[]>> = {
    doing: ["InProgress"],
    done: ["Completed"],
    todo: ["Proposed"],
  };
  const wanted = categories[column] ?? [];
  return snapshot.states
    .find((entry) => entry.type === row.type)
    ?.states.find((state) => wanted.includes(state.category))?.name;
}

type LaneEdit = { readonly field: Field; readonly value: string | null } | undefined;

/** No move: a lane by state or type, or a lane the board does not know. */
const noLaneEdit: LaneEdit = undefined;

/** The field each grouping's lane stands for, and the value a card moved into a lane takes: a person, an area, a
 * sprint, a priority. A lane by state or type takes no move. */
const laneEdits: Readonly<Record<Grouping, (snapshot: SnapshotOutput, lane: string) => LaneEdit>> =
  {
    area: (snapshot, lane) => {
      const path = snapshot.areas.find((area) => area.endsWith(lane));
      return path === undefined ? undefined : { field: "area", value: path };
    },
    assignee: (_snapshot, lane) => ({
      field: "assignee",
      value: lane === "Unassigned" ? null : lane,
    }),
    iteration: (snapshot, lane) => {
      const path = snapshot.iterations.find((iteration) => iteration.name === lane)?.path;
      return path === undefined ? undefined : { field: "iteration", value: path };
    },
    none: () => noLaneEdit,
    priority: (_snapshot, lane) => ({
      field: "priority",
      value: lane.startsWith("P") ? lane.slice(1) : null,
    }),
    state: () => noLaneEdit,
    type: () => noLaneEdit,
  };

function laneEdit(snapshot: SnapshotOutput, grouping: Grouping, lane: string): LaneEdit {
  return laneEdits[grouping](snapshot, lane);
}

function ItemBoard({
  snapshot,
  edit,
  rows,
  grouping,
  selected,
  choose,
  open,
}: ItemBoardProps): ReactElement {
  const groups = grouping === "none" ? undefined : grouped(rows, grouping);
  const cards =
    groups === undefined
      ? cardsOf(rows)
      : groups.flatMap((group) => cardsOf(group.rows, group.name));
  return (
    <Board
      aria-label="Work items"
      className="min-w-0 flex-1"
      columns={workflow.map((column) => ({
        aside: cards.filter((card) => card.column === column.id).length,
        id: column.id,
        title: column.title,
      }))}
      lanes={groups?.map((group) => ({ id: group.name, title: group.name }))}
      items={cards}
      cardLabel={(card) => `${String(card.row.id)} ${card.row.title}`}
      renderCard={(card) => <TicketCard row={card.row} showAssignee={grouping !== "assignee"} />}
      selected={selected === undefined ? undefined : String(selected)}
      onSelect={(card) => {
        choose(card.row.id);
      }}
      onOpen={(card) => {
        open(card.row.id);
      }}
      empty={() => "Nothing here"}
      canMove={(card, to) =>
        to.column === card.column
          ? to.lane !== card.lane &&
            to.lane !== undefined &&
            laneEdit(snapshot, grouping, to.lane) !== undefined
          : stateFor(snapshot, card.row, to.column) !== undefined && to.lane === card.lane
      }
      onMove={(card, to) => {
        if (to.column !== card.column) {
          edit([card.row.id], "state", stateFor(snapshot, card.row, to.column) ?? null);
        } else if (to.lane !== undefined) {
          const change = laneEdit(snapshot, grouping, to.lane);
          if (change !== undefined) {
            edit([card.row.id], change.field, change.value);
          }
        }
      }}
    />
  );
}

export { ItemBoard };
