/* How a page with a list and a peek panel walks it: the TUI's `j` and `k`, which move the choice one step through the
 * page's order, stopping at either end (with nothing chosen either key takes the first); and the table's sort, kept by
 * the page rather than the table, so the keys, the panel's Previous and Next and the table all agree on the order. */

import { useShortcut } from "@basis/ui";
import { useState } from "react";

import type { RowOutput } from "#api/client.ts";
import { sortRows } from "#board/display.ts";
import type { Sort } from "#board/display.ts";

function stepped<Entry>(
  order: readonly Entry[],
  chosen: Entry | undefined,
  by: number,
): Entry | undefined {
  const at = chosen === undefined ? -1 : order.indexOf(chosen);
  return order[Math.max(0, Math.min(order.length - 1, at + by))];
}

function useStepKeys<Entry>(
  order: readonly Entry[],
  chosen: Entry | undefined,
  choose: (entry: Entry) => void,
  noun = "item",
): void {
  const step = (by: number): void => {
    const next = stepped(order, chosen, by);
    if (next !== undefined) {
      choose(next);
    }
  };
  useShortcut("j", `Next ${noun}`, () => {
    step(1);
  });
  useShortcut("k", `Previous ${noun}`, () => {
    step(-1);
  });
}

interface OwnSort {
  readonly sort: Sort | undefined;
  readonly handleSortChange: (sort: Sort | undefined) => void;
  /** The rows in the sort's order, or as they came with none. */
  readonly sorted: (rows: readonly RowOutput[]) => readonly RowOutput[];
}

/** The table's sort, the page's: the rows' own order until a header is clicked. */
function useOwnSort(): OwnSort {
  const [sort, setSort] = useState<Sort | undefined>();
  return {
    handleSortChange: setSort,
    sort,
    sorted: (rows) => (sort === undefined ? rows : sortRows(rows, sort)),
  };
}

export { useOwnSort, useStepKeys, type OwnSort };
