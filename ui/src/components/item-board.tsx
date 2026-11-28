/* The board layout of a list of work items: a column for each value of one field (the workflow stage unless the page
 * pivots it: a person, a sprint, a priority or an area) and a lane for each group when the page groups, such as one
 * per person. A card moved across columns takes the column's value: a stage moves its state, a person assigns it, a
 * sprint, a priority or an area sets that field; a card moved across lanes takes the lane's, where a lane stands for a
 * field that can be set. Each edit goes through the shared edit path, with its undo. Column and lane headings show
 * their counts, and remaining hours when any, and lead to their rows. */

import { Board, Num } from "@basis/ui";
import type { BoardLane } from "@basis/ui";
import { sumPrecise } from "@basis/ui/numbers";
import type { ReactElement, ReactNode } from "react";

import type { Field, RowOutput, SnapshotOutput } from "#api/client.ts";
import { keyLabel, keyOf, keysOf, noValue } from "#board/items-pivot.ts";
import type { BoardColumnField } from "#board/items-pivot.ts";
import { stateFor } from "#board/moves.ts";
import { grouped, workflow } from "#board/rows.ts";
import type { Grouping } from "#board/rows.ts";
import { GroupName } from "#components/row-table-group.tsx";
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
  /** The field the columns are by. */
  readonly across: BoardColumnField;
  readonly grouping: Grouping;
  readonly selected: number | undefined;
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
}

/** A column's id on the board, which may not be empty: the key with a prefix. */
function columnId(key: string): string {
  return `k:${key}`;
}

function keyOfColumn(id: string): string {
  return id.slice(2);
}

function cardsOf(
  rows: readonly RowOutput[],
  across: BoardColumnField,
  lane?: string,
): readonly Card[] {
  return rows.flatMap((row) => {
    const key = keyOf(row, across);
    return across === "stage" && key === noValue
      ? []
      : [{ column: columnId(key), id: String(row.id), lane, row }];
  });
}

type Edit = { readonly field: Field; readonly value: string | null } | undefined;

/** No move: a lane by state, type, stage, parent or tag, or a lane the board does not know. */
const noEdit: Edit = undefined;

/** The field each grouping's lane stands for, and the value a card moved into a lane takes: a person, an area, a
 * sprint (a lane's id is the area's or sprint's whole path), a priority. Other lanes take no move. */
const laneEdits: Readonly<Record<Grouping, (snapshot: SnapshotOutput, lane: string) => Edit>> = {
  area: (snapshot, lane) =>
    snapshot.areas.includes(lane) ? { field: "area", value: lane } : undefined,
  assignee: (_snapshot, lane) => ({
    field: "assignee",
    value: lane === "Unassigned" ? null : lane,
  }),
  iteration: (snapshot, lane) =>
    snapshot.iterations.some((iteration) => iteration.path === lane)
      ? { field: "iteration", value: lane }
      : undefined,
  none: () => noEdit,
  parent: () => noEdit,
  priority: (_snapshot, lane) => ({
    field: "priority",
    value: lane.startsWith("P") ? lane.slice(1) : null,
  }),
  stage: () => noEdit,
  state: () => noEdit,
  tag: () => noEdit,
  type: () => noEdit,
};

function laneEdit(snapshot: SnapshotOutput, grouping: Grouping, lane: string): Edit {
  return laneEdits[grouping](snapshot, lane);
}

/** The edit a card dropped in a column of a pivoted board makes: the column's person, sprint, priority or area. */
const columnEdits: Readonly<Record<BoardColumnField, (key: string) => Edit>> = {
  area: (key) => ({ field: "area", value: key }),
  assignee: (key) => ({ field: "assignee", value: key === noValue ? null : key }),
  priority: (key) => ({ field: "priority", value: key === noValue ? null : key }),
  sprint: (key) => ({ field: "iteration", value: key }),
  stage: () => noEdit,
};

/** The edit a card dropped in a column of a pivoted board makes: the column's person, sprint, priority or area. */
function columnEdit(across: BoardColumnField, key: string): Edit {
  return columnEdits[across](key);
}

/** The grouping that would split cards by the same field as the columns, which leaves the board one lane. */
const sameAsColumns: Readonly<Record<BoardColumnField, Grouping>> = {
  area: "area",
  assignee: "assignee",
  priority: "priority",
  sprint: "iteration",
  stage: "stage",
};

/** A column's count and remaining hours, beside its title. Plain text: the board draws its headings twice, once
 * hidden, so a link here would be focusable inside a hidden copy. */
function Tally({ rows }: { readonly rows: readonly RowOutput[] }): ReactNode {
  const hours = sumPrecise(rows.flatMap((row) => (row.remaining === null ? [] : [row.remaining])));
  return (
    <span className="inline-flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
      <span title={`${String(rows.length)} items`}>{rows.length}</span>
      {hours > 0 ? (
        <span title="Remaining work, in hours">
          <Num value={hours} decimals={1} /> h
        </span>
      ) : null}
    </span>
  );
}

/** A board's lanes, each headed by its group's link and count. */
function lanesOf(
  groups: readonly {
    readonly name: string;
    readonly label: string;
    readonly rows: readonly RowOutput[];
  }[],
  grouping: Grouping,
): readonly BoardLane[] {
  return groups.flatMap((group) => {
    const [sample] = group.rows;
    if (sample === undefined) {
      return [];
    }
    const header = (
      <span className="flex min-w-0 items-center gap-2">
        <GroupName grouping={grouping} name={group.label} sample={sample} />
        <span className="text-xs text-muted-foreground tabular-nums">{group.rows.length}</span>
      </span>
    );
    return [{ header, id: group.name, title: group.label }];
  });
}

function ItemBoard({
  snapshot,
  edit,
  rows,
  across,
  grouping,
  selected,
  choose,
  open,
}: ItemBoardProps): ReactElement {
  const lanes =
    grouping === "none" || grouping === "tag" || grouping === sameAsColumns[across]
      ? "none"
      : grouping;
  const groups = lanes === "none" ? undefined : grouped(rows, lanes);
  const cards =
    groups === undefined
      ? cardsOf(rows, across)
      : groups.flatMap((group) => cardsOf(group.rows, across, group.name));
  const keys = across === "stage" ? workflow.map((column) => column.id) : keysOf(rows, across);
  const titleOf = (key: string): string =>
    across === "stage"
      ? (workflow.find((column) => column.id === key)?.title ?? key)
      : keyLabel(across, key);
  return (
    <Board
      aria-label="Work items"
      className="min-w-0 flex-1"
      columns={keys.map((key) => {
        const held = cards.filter((card) => card.column === columnId(key)).map((card) => card.row);
        return {
          aside: <Tally rows={held} />,
          id: columnId(key),
          title: titleOf(key),
        };
      })}
      lanes={groups === undefined ? undefined : lanesOf(groups, lanes)}
      items={cards}
      cardLabel={(card) => `${String(card.row.id)} ${card.row.title}`}
      renderCard={(card) => (
        <TicketCard row={card.row} showAssignee={lanes !== "assignee" && across !== "assignee"} />
      )}
      selected={selected === undefined ? undefined : String(selected)}
      onSelect={(card) => {
        choose(card.row.id);
      }}
      onOpen={(card) => {
        open(card.row.id);
      }}
      empty={() => "Nothing here"}
      canMove={(card, to) => {
        if (to.column === card.column) {
          return (
            to.lane !== card.lane &&
            to.lane !== undefined &&
            laneEdit(snapshot, lanes, to.lane) !== undefined
          );
        }
        if (to.lane !== card.lane) {
          return false;
        }
        return across === "stage"
          ? stateFor(snapshot, card.row, keyOfColumn(to.column)) !== undefined
          : columnEdit(across, keyOfColumn(to.column)) !== undefined;
      }}
      onMove={(card, to) => {
        if (to.column !== card.column) {
          if (across === "stage") {
            edit(
              [card.row.id],
              "state",
              stateFor(snapshot, card.row, keyOfColumn(to.column)) ?? null,
            );
            return;
          }
          const change = columnEdit(across, keyOfColumn(to.column));
          if (change !== undefined) {
            edit([card.row.id], change.field, change.value);
          }
        } else if (to.lane !== undefined) {
          const change = laneEdit(snapshot, lanes, to.lane);
          if (change !== undefined) {
            edit([card.row.id], change.field, change.value);
          }
        }
      }}
    />
  );
}

export { ItemBoard };
