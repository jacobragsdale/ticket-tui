/* The board layout of a list of work items: a column for each workflow stage, To do, Doing, In review and Done, and a
 * lane for each group when the page groups, such as one per person. Read only until edits come in phase 2. */

import { Board } from "@basis/ui";
import type { ReactElement } from "react";

import type { RowOutput } from "#api/client.ts";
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

function ItemBoard({ rows, grouping, selected, choose, open }: ItemBoardProps): ReactElement {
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
    />
  );
}

export { ItemBoard };
