/* The matrix layout: the matched rows counted by one field down and another across, each cell its rows' count or their
 * remaining hours, tinted by its share of the largest, with each row's and column's total. A row's or column's heading
 * is a link of its kind (a person, a sprint, Items filtered by the value); a total opens its rows as a list; a cell
 * shows exactly its rows in a table beneath, stays marked, and is in the address, so it is a link, with "Open as list"
 * to go on from there. Loaded only when the matrix is first shown. */

import { ButtonLink, HeatCell, Num } from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import type { ChipOutput, RowOutput } from "#api/client.ts";
import { bothOf, keyNarrowing } from "#board/narrowing.ts";
import type { Narrowing } from "#board/narrowing.ts";
import { cellOf, cellRows, keyLabel, noValue, pivot, pivotLabels } from "#board/items-pivot.ts";
import type { PivotCell, PivotField } from "#board/items-pivot.ts";
import type { ItemsSearch, MatrixCell } from "#board/search.ts";
import { FilterLink, PersonLink, SprintLink } from "#components/links.tsx";
import { useGo, useListOf } from "#components/items/go.ts";
import { RowTable } from "#components/row-table.tsx";

interface MatrixProps {
  readonly rows: readonly RowOutput[];
  readonly down: PivotField;
  readonly across: PivotField;
  readonly measure: "count" | "hours";
  readonly cell: MatrixCell | undefined;
  readonly selected: number | undefined;
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
  /** The query's chips, which say whether a heading's tokens narrow it or would widen it. */
  readonly chips: readonly ChipOutput[];
}

/** A key's heading as the link its field takes: a person, a sprint, or Items filtered by the value. */
function KeyLink({
  field,
  keyName,
  stageLink,
}: {
  readonly field: PivotField;
  readonly keyName: string;
  readonly stageLink: ItemsSearch;
}): ReactNode {
  switch (field) {
    case "assignee": {
      return <PersonLink name={keyName === noValue ? null : keyName} />;
    }
    case "sprint": {
      return <SprintLink path={keyName} />;
    }
    case "priority": {
      return (
        <FilterLink field="priority" value={keyName === noValue ? null : keyName}>
          {keyLabel(field, keyName)}
        </FilterLink>
      );
    }
    case "area":
    case "state":
    case "type": {
      return <FilterLink field={field} value={keyName} finished={field === "state"} />;
    }
    case "stage": {
      return (
        <Link
          to="/items"
          search={stageLink}
          className="truncate underline-offset-2 hover:underline"
        >
          {keyLabel(field, keyName)}
        </Link>
      );
    }
    default: {
      return keyName;
    }
  }
}

function Amount({
  cell,
  measure,
}: {
  readonly cell: PivotCell;
  readonly measure: "count" | "hours";
}): ReactElement {
  return measure === "hours" ? (
    <Num value={cell.hours} decimals={1} />
  ) : (
    <Num value={cell.count} decimals={0} />
  );
}

function valueOf(cell: PivotCell, measure: "count" | "hours"): number {
  return measure === "hours" ? cell.hours : cell.count;
}

function Matrix({
  rows,
  down,
  across,
  measure,
  cell,
  selected,
  choose,
  open,
  chips,
}: MatrixProps): ReactElement {
  const go = useGo();
  const listOf = useListOf(chips);
  const table = pivot(rows, down, across);
  const max = Math.max(
    0,
    ...[...table.cells.values()].flatMap((line) =>
      [...line.values()].map((entry) => valueOf(entry, measure)),
    ),
  );
  const rowQuery = (key: string): Narrowing => keyNarrowing(down, key, rows);
  const columnQuery = (key: string): Narrowing => keyNarrowing(across, key, rows);
  const chosen =
    cell !== undefined && table.rowKeys.includes(cell.row) && table.columnKeys.includes(cell.column)
      ? cell
      : undefined;
  const shown =
    chosen === undefined
      ? []
      : cellRows(rows, { across, column: chosen.column, down, row: chosen.row });
  const measureWords = measure === "hours" ? "remaining hours" : "items";
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-auto">
      <div className="min-w-0 overflow-x-auto">
        <table
          aria-label={`Items by ${pivotLabels[down].toLowerCase()} and ${pivotLabels[across].toLowerCase()}, ${measureWords}`}
          className="border-separate border-spacing-0 text-sm"
        >
          <thead>
            <tr>
              <th
                scope="col"
                className="sticky left-0 z-raised border-b border-border bg-background px-2 py-1 text-left text-xs font-medium text-muted-foreground"
              >
                {pivotLabels[down]} \ {pivotLabels[across]}
              </th>
              {table.columnKeys.map((key) => (
                <th
                  key={key}
                  scope="col"
                  className="max-w-40 border-b border-border px-2 py-1 text-right text-xs font-medium"
                >
                  <span className="inline-flex max-w-full justify-end">
                    <KeyLink field={across} keyName={key} stageLink={listOf(columnQuery(key))} />
                  </span>
                </th>
              ))}
              <th
                scope="col"
                className="border-b border-border px-2 py-1 text-right text-xs font-medium text-muted-foreground"
              >
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {table.rowKeys.map((rowKey) => (
              <tr key={rowKey}>
                <th
                  scope="row"
                  className="sticky left-0 z-raised max-w-48 border-b border-border bg-background px-2 py-1 text-left font-normal"
                >
                  <KeyLink field={down} keyName={rowKey} stageLink={listOf(rowQuery(rowKey))} />
                </th>
                {table.columnKeys.map((columnKey) => {
                  const entry = cellOf(table, rowKey, columnKey);
                  const marked = chosen?.row === rowKey && chosen.column === columnKey;
                  const words = `${keyLabel(down, rowKey)} · ${keyLabel(across, columnKey)}`;
                  return (
                    <td
                      key={columnKey}
                      className={
                        marked
                          ? "min-w-16 border-b border-border p-2 outline-2 -outline-offset-2 outline-ring"
                          : "min-w-16 border-b border-border p-2"
                      }
                    >
                      {entry.count === 0 ? (
                        <span
                          className="block text-right text-muted-foreground"
                          title={`${words}: none`}
                        >
                          ·
                        </span>
                      ) : (
                        <HeatCell
                          scale="sequential"
                          min={0}
                          max={max}
                          value={valueOf(entry, measure)}
                        >
                          <button
                            type="button"
                            aria-pressed={marked}
                            title={`${words}: ${String(entry.count)} items`}
                            className="block w-full cursor-pointer text-right underline-offset-2 hover:underline"
                            onClick={() => {
                              go({
                                cell: marked ? undefined : [rowKey, columnKey],
                              });
                            }}
                          >
                            <span className="sr-only">{words}: </span>
                            <Amount cell={entry} measure={measure} />
                          </button>
                        </HeatCell>
                      )}
                    </td>
                  );
                })}
                <td className="border-b border-border px-2 py-1 text-right font-medium tabular-nums">
                  <Link
                    to="/items"
                    search={listOf(rowQuery(rowKey))}
                    className="underline-offset-2 hover:underline"
                  >
                    <Amount
                      cell={table.rowTotals.get(rowKey) ?? { count: 0, hours: 0 }}
                      measure={measure}
                    />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th
                scope="row"
                className="sticky left-0 z-raised bg-background px-2 py-1 text-left text-xs font-medium text-muted-foreground"
              >
                Total
              </th>
              {table.columnKeys.map((key) => (
                <td key={key} className="px-2 py-1 text-right font-medium tabular-nums">
                  <Link
                    to="/items"
                    search={listOf(columnQuery(key))}
                    className="underline-offset-2 hover:underline"
                  >
                    <Amount
                      cell={table.columnTotals.get(key) ?? { count: 0, hours: 0 }}
                      measure={measure}
                    />
                  </Link>
                </td>
              ))}
              <td className="px-2 py-1 text-right font-semibold tabular-nums">
                <Amount cell={table.total} measure={measure} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {chosen === undefined ? (
        <p className="text-xs text-muted-foreground">Choose a cell to list its items.</p>
      ) : (
        <section aria-label="The cell's items" className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {keyLabel(down, chosen.row)} · {keyLabel(across, chosen.column)}
              <span className="ml-2 tabular-nums">{shown.length}</span>
            </h2>
            <ButtonLink
              variant="outline"
              size="xs"
              render={
                <Link
                  to="/items"
                  search={listOf(bothOf(rowQuery(chosen.row), columnQuery(chosen.column)))}
                />
              }
            >
              Open as list
            </ButtonLink>
          </div>
          <RowTable
            label="The cell's items"
            rows={shown}
            selected={selected}
            onChoose={choose}
            onOpen={open}
          />
        </section>
      )}
    </div>
  );
}

export { Matrix };
