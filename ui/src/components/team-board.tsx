/* Team's board: a lane per person across the four workflow columns, each lane headed by the person at a glance.
 * Dragging a card across columns changes its state, across lanes its assignee. On a phone's width the people stack
 * instead, each header above a board of their own, so the header stays in view as that board scrolls sideways; a card
 * then moves between columns only, and its assignee changes from its actions menu. */

import { Board } from "@basis/ui";
import type { BoardProps } from "@basis/ui";
import type { ReactElement } from "react";

import type { RowOutput, SnapshotOutput } from "#api/client.ts";
import type { ItemActions } from "#board/item-actions.ts";
import { stateFor } from "#board/moves.ts";
import { workflow } from "#board/rows.ts";
import { doneShownFor } from "#board/team-board.ts";
import type { TeamCard } from "#board/team-board.ts";
import { useNarrow } from "#board/team-width.ts";
import { TeamLane } from "#components/team-lane.tsx";
import type { TeamLaneProps } from "#components/team-lane.tsx";
import { TicketCard } from "#components/ticket-card.tsx";

interface TeamBoardProps {
  readonly snapshot: SnapshotOutput;
  readonly cards: readonly TeamCard[];
  readonly people: readonly string[];
  /** What each person's header shows. */
  readonly lane: (name: string) => TeamLaneProps;
  readonly density: "comfortable" | "compact";
  readonly selected: number | undefined;
  readonly actions: ItemActions;
  readonly choose: (row: RowOutput) => void;
  readonly open: (row: RowOutput) => void;
}

function columnsOf(cards: readonly TeamCard[]): readonly {
  readonly id: string;
  readonly title: string;
  readonly aside: number;
}[] {
  return workflow.map((column) => ({
    aside: cards.filter((card) => card.column === column.id).length,
    id: column.id,
    title: column.id === "done" ? `Done (${String(doneShownFor)}d)` : column.title,
  }));
}

/** What every board on the page shares: the card, choosing and opening it, and moving it. */
function boardProps(
  props: TeamBoardProps,
): Pick<
  BoardProps<TeamCard>,
  "cardLabel" | "renderCard" | "selected" | "empty" | "onSelect" | "onOpen" | "canMove" | "onMove"
> {
  const { snapshot, actions, density } = props;
  return {
    canMove: (card, to) =>
      to.column === card.column
        ? to.lane !== undefined && to.lane !== card.lane
        : stateFor(snapshot, card.row, to.column) !== undefined && to.lane === card.lane,
    cardLabel: (card) => `${String(card.row.id)} ${card.row.title}`,
    empty: (column) => (column.id === "doing" ? "nothing in progress" : ""),
    onMove: (card, to) => {
      if (to.column === card.column) {
        actions.edit([card.row.id], "assignee", to.lane ?? null);
      } else {
        actions.edit([card.row.id], "state", stateFor(snapshot, card.row, to.column) ?? null);
      }
    },
    onOpen: (card) => {
      props.open(card.row);
    },
    onSelect: (card) => {
      props.choose(card.row);
    },
    renderCard: (card) => <TicketCard row={card.row} showAssignee={false} density={density} />,
    selected: props.selected === undefined ? undefined : String(props.selected),
  };
}

/** One board per person, stacked, each under its header. */
function Stacked(props: TeamBoardProps): ReactElement {
  const shared = boardProps(props);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
      {props.people.map((name) => {
        const theirs = props.cards.flatMap((card) =>
          card.lane === name ? [{ ...card, lane: undefined }] : [],
        );
        return (
          <section key={name} aria-label={name} className="flex flex-col gap-1">
            <div className="px-2">
              <TeamLane {...props.lane(name)} />
            </div>
            <Board
              aria-label={`${name}'s work`}
              columns={columnsOf(props.cards.filter((card) => card.lane === name))}
              items={theirs}
              {...shared}
              canMove={(card, to) =>
                to.column !== card.column &&
                stateFor(props.snapshot, card.row, to.column) !== undefined
              }
            />
          </section>
        );
      })}
    </div>
  );
}

function TeamBoard(props: TeamBoardProps): ReactElement {
  const narrow = useNarrow();
  if (narrow) {
    return <Stacked {...props} />;
  }
  return (
    <Board
      aria-label="Team"
      className="min-h-0 flex-1"
      columns={columnsOf(props.cards)}
      lanes={props.people.map((name) => ({
        header: <TeamLane {...props.lane(name)} />,
        id: name,
        title: name,
      }))}
      items={props.cards}
      {...boardProps(props)}
    />
  );
}

export { TeamBoard };
