/* One person's load, as a name's hover card shows it: their open work by workflow column, how much of it is work in
 * progress against the team's soft limit, how much has gone quiet and how much is blocked. Counted from the rows the
 * page already holds, the same way Team's lane header counts them. */

import type { RowOutput } from "#api/client.ts";
import { columnOf, faded } from "#board/rows.ts";

interface PersonLoad {
  /** Open work not started. */
  readonly todo: number;
  /** Work in progress with no pull request in review. */
  readonly doing: number;
  /** Work in progress with a pull request in review. */
  readonly review: number;
  /** Work in progress, Doing and In review together, which the soft limit counts. */
  readonly wip: number;
  /** Work in progress that has gone quiet. */
  readonly quiet: number;
  /** Open work that is blocked. */
  readonly blocked: number;
}

/** The load of the person named, or of nobody's work for `null`. Finished and removed work is left out. */
function personLoad(rows: readonly RowOutput[], name: string | null): PersonLoad {
  const open = rows.flatMap((row) => {
    const column = row.assignee === name ? columnOf(row) : undefined;
    return column === undefined || column === "done" ? [] : [{ column, row }];
  });
  const count = (test: (entry: (typeof open)[number]) => boolean): number =>
    open.filter((entry) => test(entry)).length;
  const doing = count((entry) => entry.column === "doing");
  const review = count((entry) => entry.column === "review");
  return {
    blocked: count((entry) => entry.row.blocked),
    doing,
    quiet: count((entry) => faded(entry.row)),
    review,
    todo: count((entry) => entry.column === "todo"),
    wip: doing + review,
  };
}

/** The parts of a load a bar draws, in workflow order, each with its count. */
function loadParts(load: PersonLoad): readonly {
  readonly key: "todo" | "doing" | "review";
  readonly label: string;
  readonly count: number;
}[] {
  return [
    { count: load.todo, key: "todo", label: "To do" },
    { count: load.doing, key: "doing", label: "Doing" },
    { count: load.review, key: "review", label: "In review" },
  ];
}

export { loadParts, personLoad, type PersonLoad };
