/* What a card dropped on a board becomes: the state a column stands for, the first of the card's type in that
 * column's category. In review is derived from a linked pull request, not a state, so nothing is dropped there. */

import type { RowOutput, SnapshotOutput } from "#api/client.ts";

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

export { stateFor };
