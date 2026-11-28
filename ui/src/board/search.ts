/* The Items page's search parameters: the query, the area, the layout, the grouping, whether finished work shows,
 * and the chosen item. Each is optional, so a link names only what it changes, and one a stale link holds that the
 * page cannot take is dropped rather than failing the page. */

import type { HighlightOutput } from "#api/client.ts";
import { columnsOf, defaultColumns } from "#board/columns.ts";
import type { ColumnId } from "#board/columns.ts";
import { highlightsOf, sortOf, sortTextOf } from "#board/display.ts";
import type { Sort } from "#board/display.ts";
import { filterQuery } from "#board/filters.ts";
import { pivotFieldOf } from "#board/items-pivot.ts";
import type { PivotField } from "#board/items-pivot.ts";
import { groupings } from "#board/rows.ts";
import type { Grouping } from "#board/rows.ts";

interface ItemsSearch {
  /** The saved view the page was opened on, by name. */
  readonly view?: string | undefined;
  /** The sort, as `age`, `age:asc` or `priority:desc`. */
  readonly order?: string | undefined;
  /** The columns a row shows, comma-separated. */
  readonly fields?: string | undefined;
  readonly density?: "compact" | undefined;
  /** Days finished work stays on a board. */
  readonly done?: number | undefined;
  /** Highlight rules, as JSON. */
  readonly hl?: string | undefined;
  readonly query?: string | undefined;
  /** An area every row is narrowed to, from before the area was a filter like any other: read into the query. */
  readonly area?: string | undefined;
  readonly layout?: "list" | "board" | "matrix" | undefined;
  /** A list's groups, a board's lanes, a matrix's rows. */
  readonly group?: Grouping | undefined;
  /** The field a board's or a matrix's columns are by: `stage` unless set. */
  readonly columns?: PivotField | undefined;
  /** What a matrix's cells count: rows unless `hours`, their remaining hours. */
  readonly measure?: "hours" | undefined;
  /** The matrix cell whose rows show beneath it, by its row's and its column's key: `["Avery Chen","doing"]`. */
  readonly cell?: readonly [string, string] | undefined;
  /** Whether the summary strip shows. */
  readonly summary?: boolean | undefined;
  readonly finished?: boolean | undefined;
  readonly sel?: number | undefined;
}

/** A matrix cell, by its row's key and its column's key. */
interface MatrixCell {
  readonly row: string;
  readonly column: string;
}

/** The search parameters with every default filled in. */
interface ItemsView {
  readonly view: string | undefined;
  /** The sort chosen; `undefined` for none, when the server's ranking or the default order holds. */
  readonly sort: Sort | undefined;
  readonly columns: readonly ColumnId[];
  readonly density: "comfortable" | "compact";
  readonly done: number;
  readonly highlights: readonly HighlightOutput[];
  /** The query, an old link's area read into it. */
  readonly query: string;
  /** Always empty: kept for the saved views' `web.area`, which the query now holds. */
  readonly area: string;
  readonly layout: "list" | "board" | "matrix";
  readonly group: Grouping;
  /** The field a board's or a matrix's columns are by. */
  readonly across: PivotField;
  readonly measure: "count" | "hours";
  readonly cell: MatrixCell | undefined;
  readonly summary: boolean;
  readonly finished: boolean;
  readonly sel: number | undefined;
}

/** A text value from the address. The router reads each value as JSON first, so `?query=1234` or `?sprint=2024`
 * arrives as a number, which is the text it was typed as. */
function text(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return typeof value === "string" && value !== "" ? value : undefined;
}

function grouping(value: unknown): Grouping | undefined {
  return groupings.find((entry) => entry === value);
}

function selection(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

function layoutOf(value: unknown): "board" | "matrix" | undefined {
  return value === "board" || value === "matrix" ? value : undefined;
}

/** A matrix cell from the address, where the router has read its JSON already; `undefined` for anything else. */
function cellOf(value: unknown): MatrixCell | undefined {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!Array.isArray(parsed)) {
    return undefined;
  }
  const pair: readonly unknown[] = parsed;
  const [row, column] = pair;
  return pair.length === 2 && typeof row === "string" && typeof column === "string"
    ? { column, row }
    : undefined;
}

/** The search parameters a URL holds, as the page takes them: TanStack Router's `validateSearch`. */
function validateItemsSearch(raw: Readonly<Record<string, unknown>>): ItemsSearch {
  const cell = cellOf(raw["cell"]);
  return {
    area: text(raw["area"]),
    cell: cell === undefined ? undefined : [cell.row, cell.column],
    columns: pivotFieldOf(raw["columns"]),
    density: raw["density"] === "compact" ? "compact" : undefined,
    done: typeof raw["done"] === "number" && raw["done"] >= 0 ? raw["done"] : undefined,
    fields: text(raw["fields"]),
    finished: raw["finished"] === true ? true : undefined,
    // The router reads a JSON value in the address as JSON already.
    hl: Array.isArray(raw["hl"]) ? JSON.stringify(raw["hl"]) : text(raw["hl"]),
    measure: raw["measure"] === "hours" ? "hours" : undefined,
    order: sortTextOf(raw["order"]),
    view: text(raw["view"]),
    group: grouping(raw["group"]),
    layout: layoutOf(raw["layout"]),
    query: typeof raw["query"] === "string" ? raw["query"] : undefined,
    sel: selection(raw["sel"]),
    summary: raw["summary"] === true ? true : undefined,
  };
}

/** Days finished work stays on a board unless a view says otherwise. */
const defaultDoneDays = 3;

/** The query with an old link's area read into it, as the token that selects the area. */
function withArea(query: string, area: string | undefined): string {
  if (area === undefined || area === "") {
    return query;
  }
  const token = filterQuery("area", area);
  return query.trim() === "" ? token : `${query.trimEnd()} ${token}`;
}

function itemsView(search: ItemsSearch): ItemsView {
  return {
    across: search.columns ?? "stage",
    area: "",
    cell: cellOf(search.cell),
    density: search.density ?? "comfortable",
    done: search.done ?? defaultDoneDays,
    columns: columnsOf(search.fields) ?? defaultColumns,
    finished: search.finished ?? false,
    highlights: highlightsOf(search.hl),
    measure: search.measure ?? "count",
    sort: sortOf(search.order),
    summary: search.summary ?? false,
    view: search.view,
    group: search.group ?? "none",
    layout: search.layout ?? "list",
    query: withArea(search.query ?? "", search.area),
    sel: search.sel,
  };
}

export {
  itemsView,
  selection,
  text,
  validateItemsSearch,
  type ItemsSearch,
  type ItemsView,
  type MatrixCell,
};
