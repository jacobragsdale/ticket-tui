/* The row table's header: each column's name, which sorts by it, its sort's arrow, and its menu (sort, group by it,
 * hide it), and the column picker at the header's end. */

import {
  ArrowDownIcon,
  ArrowUpIcon,
  Button,
  Columns3Icon,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EllipsisIcon,
} from "@basis/ui";
import type { ReactElement } from "react";

import {
  columnGrouping,
  columnIds,
  columnLabels,
  defaultColumns,
  shownColumns,
} from "#board/columns.ts";
import type { ColumnId } from "#board/columns.ts";
import { nextSort, sortLabel } from "#board/display.ts";
import type { Sort } from "#board/display.ts";
import type { Grouping } from "#board/rows.ts";
import { HeadCell } from "#components/row-table-cells.tsx";

/** The table's state: each of sort, columns and grouping the page's when it keeps it, else the table's own. */
interface TableState {
  readonly sort: Sort | undefined;
  readonly setSort: (sort: Sort | undefined) => void;
  readonly shown: readonly ColumnId[];
  readonly setShown: (columns: readonly ColumnId[]) => void;
  readonly grouping: Grouping;
  /** `undefined` when rows cannot be regrouped: the page made its own groups. */
  readonly setGrouping: ((grouping: Grouping) => void) | undefined;
}

function GroupItem({
  id,
  state,
}: {
  readonly id: ColumnId;
  readonly state: TableState;
}): ReactElement | null {
  const grouping = columnGrouping(id);
  const { setGrouping } = state;
  if (grouping === undefined || setGrouping === undefined) {
    return null;
  }
  return (
    <DropdownMenuItem
      onClick={() => {
        setGrouping(state.grouping === grouping ? "none" : grouping);
      }}
    >
      {state.grouping === grouping ? "Stop grouping" : `Group by ${columnLabels[id].toLowerCase()}`}
    </DropdownMenuItem>
  );
}

function HeaderMenu({
  id,
  state,
}: {
  readonly id: ColumnId;
  readonly state: TableState;
}): ReactElement {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-xs" aria-label={`${columnLabels[id]} column`} />}
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem
          onClick={() => {
            state.setSort({ dir: "asc", field: id });
          }}
        >
          <ArrowUpIcon />
          Sort ascending
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            state.setSort({ dir: "desc", field: id });
          }}
        >
          <ArrowDownIcon />
          Sort descending
        </DropdownMenuItem>
        {state.sort?.field === id ? (
          <DropdownMenuItem
            onClick={() => {
              state.setSort(undefined);
            }}
          >
            Clear the sort
          </DropdownMenuItem>
        ) : null}
        <GroupItem id={id} state={state} />
        {id === "title" ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => {
                state.setShown(state.shown.filter((shown) => shown !== id));
              }}
            >
              Hide column
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ariaSort(sorted: Sort | undefined): "ascending" | "descending" | undefined {
  if (sorted === undefined) {
    return undefined;
  }
  return sorted.dir === "asc" ? "ascending" : "descending";
}

function SortArrow({ sorted }: { readonly sorted: Sort | undefined }): ReactElement | null {
  if (sorted === undefined) {
    return null;
  }
  return sorted.dir === "asc" ? (
    <ArrowUpIcon className="size-3 shrink-0" />
  ) : (
    <ArrowDownIcon className="size-3 shrink-0" />
  );
}

/** A column's header: its name, a button that sorts by it, ascending, then descending, then not. */
function HeaderCell({
  id,
  state,
}: {
  readonly id: ColumnId;
  readonly state: TableState;
}): ReactElement {
  const sorted = state.sort?.field === id ? state.sort : undefined;
  const label = columnLabels[id];
  return (
    <HeadCell
      id={id}
      sort={ariaSort(sorted)}
      menu={<HeaderMenu id={id} state={state} />}
      button={
        <button
          type="button"
          aria-label={`${label}, sort`}
          className="flex min-w-0 items-center gap-1 rounded-sm hover:text-foreground"
          title={sorted === undefined ? `Sort by ${label.toLowerCase()}` : sortLabel(sorted)}
          onClick={() => {
            state.setSort(nextSort(state.sort, id));
          }}
        >
          <span className="truncate">{label}</span>
          <SortArrow sorted={sorted} />
        </button>
      }
    />
  );
}

/** The column picker at the header's end: every column, ticked when shown, and Reset. */
function ColumnPicker({ state }: { readonly state: TableState }): ReactElement {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Columns" />}>
        <Columns3Icon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {columnIds
          .filter((id) => id !== "title")
          .map((id) => (
            <DropdownMenuCheckboxItem
              key={id}
              checked={state.shown.includes(id)}
              onCheckedChange={(checked) => {
                state.setShown(
                  columnIds.filter((shown) =>
                    shown === id ? checked : state.shown.includes(shown),
                  ),
                );
              }}
            >
              {columnLabels[id]}
            </DropdownMenuCheckboxItem>
          ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => {
            state.setShown(defaultColumns);
          }}
        >
          Reset
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The header row, sticking to the top of a table that scrolls; the column picker sits at its far end. */
function HeaderRow({
  state,
  ticks,
}: {
  readonly state: TableState;
  readonly ticks: boolean;
}): ReactElement {
  return (
    <thead className="sticky top-0 z-raised flex flex-col bg-background">
      <tr className="relative flex min-h-8 w-full items-center gap-3 border-b border-border pr-10 pl-3">
        {ticks ? (
          <th scope="col" className="w-5 shrink-0">
            <span className="sr-only">Selected</span>
          </th>
        ) : null}
        {shownColumns(state.shown).map((id) => (
          <HeaderCell key={id} id={id} state={state} />
        ))}
        <th scope="col" className="absolute right-2 flex items-center">
          <span className="sr-only">Columns</span>
          <ColumnPicker state={state} />
        </th>
      </tr>
    </thead>
  );
}

export { HeaderRow, type TableState };
