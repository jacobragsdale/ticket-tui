/* A row of the row table: its checkbox, shown on hover, on the chosen row or once anything is ticked, then a cell per
 * column, the title a button stretched over the whole row. */

import { Checkbox } from "@basis/ui";
import type { ReactElement } from "react";

import type { HighlightOutput, RowOutput } from "#api/client.ts";
import type { ColumnId } from "#board/columns.ts";
import { Cell, TitleCell } from "#components/row-table-cells.tsx";
import type { CellContext } from "#components/row-table-cells.tsx";

const rowLooks = {
  chosen: {
    comfortable:
      "content-auto relative isolate flex min-h-8 w-full items-center gap-3 rounded-sm bg-selection pr-10 pl-3 text-sm",
    compact:
      "content-auto relative isolate flex min-h-6 w-full items-center gap-3 rounded-sm bg-selection pr-10 pl-3 text-xs",
  },
  plain: {
    comfortable:
      "group/row content-auto relative isolate flex min-h-8 w-full items-center gap-3 rounded-sm pr-10 pl-3 text-sm hover:bg-muted",
    compact:
      "group/row content-auto relative isolate flex min-h-6 w-full items-center gap-3 rounded-sm pr-10 pl-3 text-xs hover:bg-muted",
  },
} as const;

/** The checkbox's place: shown while the pointer is on its row, the row is chosen, or anything is ticked. */
const tickLooks = {
  hidden: "invisible relative z-raised flex w-5 shrink-0 items-center group-hover/row:visible",
  shown: "relative z-raised flex w-5 shrink-0 items-center",
} as const;

/** How every row of a table looks: its columns, its density, and its checkbox. */
interface RowLook {
  readonly columns: readonly ColumnId[];
  readonly density: "comfortable" | "compact";
  readonly ticks: boolean;
  readonly anyTicked: boolean;
}

function Row({
  row,
  chosen,
  ticked,
  tone,
  look,
  onToggle: handleToggle,
  onChoose: handleChoose,
  onOpen: handleOpen,
}: {
  readonly row: RowOutput;
  readonly chosen: boolean;
  readonly ticked: boolean;
  /** The colour of the highlight rule that matched the row, if one did. */
  readonly tone: HighlightOutput["tone"] | undefined;
  readonly look: RowLook;
  readonly onToggle: ((id: number) => void) | undefined;
  readonly onChoose: (id: number) => void;
  readonly onOpen: (id: number) => void;
}): ReactElement {
  const context: CellContext = { avatars: look.density === "comfortable", handleChoose };
  return (
    <tr data-row={row.id} className={rowLooks[chosen ? "chosen" : "plain"][look.density]}>
      {look.ticks ? (
        <td className={look.anyTicked || chosen ? tickLooks.shown : tickLooks.hidden}>
          <Checkbox
            checked={ticked}
            aria-label={`Select ${String(row.id)}`}
            onCheckedChange={() => {
              handleToggle?.(row.id);
            }}
          />
        </td>
      ) : null}
      {look.columns.map((id) =>
        id === "title" ? (
          <TitleCell
            key={id}
            row={row}
            chosen={chosen}
            tone={tone}
            onChoose={handleChoose}
            onOpen={handleOpen}
          />
        ) : (
          <Cell key={id} id={id} row={row} context={context} />
        ),
      )}
    </tr>
  );
}

export { Row, type RowLook };
