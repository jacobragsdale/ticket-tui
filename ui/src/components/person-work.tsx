/* A person's work by stage: their open work and what they finished since yesterday, as a list grouped by workflow
 * column (To do, Doing, In review, Done) or as a one-lane board of the same four columns, where dragging a card
 * changes its state. A phone's width always shows the list. Choosing an item puts it in the page's peek panel. */

import { Board } from "@basis/ui";
import type { ReactElement } from "react";

import type { RowOutput, SnapshotOutput } from "#api/client.ts";
import type { PersonWords } from "#board/people.ts";
import { ownColumns } from "#board/columns.ts";
import type { OwnSort } from "#board/walk.ts";
import type { ItemActions } from "#board/item-actions.ts";
import { stateFor } from "#board/moves.ts";
import { stagesOf } from "#board/person-stages.ts";
import { columnOf, workflow } from "#board/rows.ts";
import { useWide } from "#board/screen.ts";
import { RowTable } from "#components/row-table.tsx";
import { TicketCard } from "#components/ticket-card.tsx";

interface PersonWorkProps {
  readonly snapshot: SnapshotOutput;
  readonly name: string;
  readonly words: PersonWords;
  readonly rows: readonly RowOutput[];
  readonly layout: "list" | "board";
  readonly selected: number | undefined;
  readonly actions: ItemActions;
  readonly onChoose: (id: number) => void;
  readonly onOpen: (id: number) => void;
  /** The list's sort, the page's, so `j` and `k` and the panel walk the rows as shown. */
  readonly tableSort: OwnSort;
}

function PersonWork(props: PersonWorkProps): ReactElement {
  const narrow = !useWide();
  const { snapshot, rows, actions } = props;
  if (props.layout === "list" || narrow) {
    return (
      <RowTable
        label={`${props.name}'s work`}
        groups={stagesOf(rows).map((stage) => ({
          key: stage.key,
          rows: props.tableSort.sorted(stage.rows),
          title: stage.title,
        }))}
        sort={props.tableSort.sort}
        onSortChange={props.tableSort.handleSortChange}
        columns={ownColumns}
        selected={props.selected}
        onChoose={props.onChoose}
        onOpen={props.onOpen}
        empty={`Nothing open is assigned to ${props.words.object}.`}
      />
    );
  }
  const cards = rows.flatMap((row) => {
    const column = columnOf(row);
    return column === undefined ? [] : [{ column, id: String(row.id), row }];
  });
  return (
    <Board
      aria-label={`${props.name}'s work`}
      columns={workflow.map((column) => ({
        aside: cards.filter((card) => card.column === column.id).length,
        id: column.id,
        title: column.title,
      }))}
      items={cards}
      cardLabel={(card) => `${String(card.row.id)} ${card.row.title}`}
      renderCard={(card) => <TicketCard row={card.row} showAssignee={false} />}
      selected={props.selected === undefined ? undefined : String(props.selected)}
      empty={(column) => (column.id === "doing" ? "nothing in progress" : "")}
      onSelect={(card) => {
        props.onChoose(card.row.id);
      }}
      onOpen={(card) => {
        props.onOpen(card.row.id);
      }}
      canMove={(card, to) =>
        to.column !== card.column && stateFor(snapshot, card.row, to.column) !== undefined
      }
      onMove={(card, to) => {
        actions.edit([card.row.id], "state", stateFor(snapshot, card.row, to.column) ?? null);
      }}
    />
  );
}

export { PersonWork };
