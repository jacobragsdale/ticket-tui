/* The fields Items lays its rows out by, beside the list's grouping: a board's columns and a matrix's rows and columns.
 * Each field gives a row one key (its workflow stage, state, person, sprint path, area path, type or priority), puts
 * the keys in a reading order, names them, and writes the query that selects them, so a column, a cell or a bar opens
 * exactly its rows. The counting is here, pure, and the page only draws it. */

import type { RowOutput } from "#api/client.ts";
import { filterQuery } from "#board/filters.ts";
import { columnOf, leaf, workflow } from "#board/rows.ts";
import type { Grouping } from "#board/rows.ts";

const pivotFields = ["stage", "state", "assignee", "sprint", "area", "type", "priority"] as const;
type PivotField = (typeof pivotFields)[number];

const pivotLabels: Readonly<Record<PivotField, string>> = {
  area: "Area",
  assignee: "Assignee",
  priority: "Priority",
  sprint: "Sprint",
  stage: "Stage",
  state: "State",
  type: "Type",
};

/** The fields a board's columns may be by: those a move across can edit, and the workflow stage. */
const boardColumnFields = ["stage", "assignee", "sprint", "priority", "area"] as const;
type BoardColumnField = (typeof boardColumnFields)[number];

function pivotFieldOf(value: unknown): PivotField | undefined {
  return pivotFields.find((field) => field === value);
}

function boardColumnFieldOf(value: unknown): BoardColumnField | undefined {
  return boardColumnFields.find((field) => field === value);
}

/** The key of a row with no value for the field: no one, no priority. */
const noValue = "";

/** The field a list's grouping stands for, as a matrix's rows; `undefined` for none, a parent or a tag. */
const groupingFields: Partial<Readonly<Record<Grouping, PivotField>>> = {
  area: "area",
  assignee: "assignee",
  iteration: "sprint",
  priority: "priority",
  stage: "stage",
  state: "state",
  type: "type",
};

function fieldOfGrouping(grouping: Grouping): PivotField | undefined {
  return groupingFields[grouping];
}

/** The grouping a field stands for, as a board's lanes and a matrix's rows are kept in the address. */
const fieldGroupings: Readonly<Record<PivotField, Grouping>> = {
  area: "area",
  assignee: "assignee",
  priority: "priority",
  sprint: "iteration",
  stage: "stage",
  state: "state",
  type: "type",
};

function groupingOfField(field: PivotField): Grouping {
  return fieldGroupings[field];
}

const keys: Readonly<Record<PivotField, (row: RowOutput) => string>> = {
  area: (row) => row.area,
  assignee: (row) => row.assignee ?? noValue,
  priority: (row) => (row.priority === null ? noValue : String(row.priority)),
  sprint: (row) => row.iteration,
  stage: (row) => columnOf(row) ?? noValue,
  state: (row) => row.state,
  type: (row) => row.type,
};

/** The key a row has under a field: its stage's id, its state, its person (`""` for no one), its sprint's or area's
 * path, its type, its priority (`""` for none). */
function keyOf(row: RowOutput, field: PivotField): string {
  return keys[field](row);
}

/** A key's words: a stage's title, a path's last segment, `P2`, "Unassigned". */
function keyLabel(field: PivotField, key: string): string {
  if (field === "stage") {
    return workflow.find((column) => column.id === key)?.title ?? "Removed";
  }
  if (field === "sprint" || field === "area") {
    return leaf(key);
  }
  if (key === noValue) {
    return field === "assignee" ? "Unassigned" : "No priority";
  }
  return field === "priority" ? `P${key}` : key;
}

const categoryOrder: Readonly<Record<RowOutput["category"], number>> = {
  Completed: 3,
  InProgress: 1,
  Proposed: 0,
  Removed: 4,
  Resolved: 2,
  Unknown: 5,
};

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** The keys the rows hold under a field, in a reading order: stages by the workflow, states by their category, the
 * rest by name, the empty key last. */
function keysOf(rows: readonly RowOutput[], field: PivotField): readonly string[] {
  if (field === "stage") {
    const held = new Set(rows.map((row) => keyOf(row, field)));
    return workflow.map((column) => column.id).filter((id) => held.has(id));
  }
  const samples = new Map<string, RowOutput>();
  for (const row of rows) {
    const key = keyOf(row, field);
    if (!samples.has(key)) {
      samples.set(key, row);
    }
  }
  const rank = (key: string): string => {
    const sample = samples.get(key);
    return field === "state" && sample !== undefined
      ? `${String(categoryOrder[sample.category])}${key}`
      : key;
  };
  return [...samples.keys()].toSorted(
    (left, right) =>
      Number(left === noValue) - Number(right === noValue) ||
      collator.compare(rank(left), rank(right)),
  );
}

/** Code chips that put work in progress in review. */
const reviewCodes = ["open", "draft", "failing", "approved"] as const;

/** The states each stage holds among `rows`, as `state:` tokens. */
function stateTokens(rows: readonly RowOutput[], stage: string): readonly string[] {
  const states = new Set(rows.filter((row) => columnOf(row) === stage).map((row) => row.state));
  return [...states].toSorted(collator.compare).map((state) => filterQuery("state", state));
}

function stageQuery(key: string, rows: readonly RowOutput[]): string {
  const states = stateTokens(rows, key);
  if (key === "doing") {
    return [...states, ...reviewCodes.map((code) => `-code:${code}`)].join(" ");
  }
  if (key === "review") {
    return [...states, ...reviewCodes.map((code) => `code:${code}`)].join(" ");
  }
  return states.join(" ");
}

const keyQueries: Readonly<
  Record<PivotField, (key: string, rows: readonly RowOutput[]) => string>
> = {
  area: (key) => filterQuery("area", key),
  assignee: (key) => filterQuery("assignee", key === noValue ? null : key),
  priority: (key) => filterQuery("priority", key === noValue ? null : key),
  sprint: (key) => filterQuery("iteration", key),
  stage: stageQuery,
  state: (key) => filterQuery("state", key),
  type: (key) => filterQuery("type", key),
};

/** The query that selects a key's rows: a stage is its states among `rows` (Doing leaves out work in review, In
 * review keeps only it), a person or a priority of none is `@none` or `—`, the rest the value itself. */
function keyQuery(field: PivotField, key: string, rows: readonly RowOutput[]): string {
  return keyQueries[field](key, rows);
}

/** One cell of a pivot: its rows' count and remaining hours. */
interface PivotCell {
  readonly count: number;
  readonly hours: number;
}

const emptyCell: PivotCell = { count: 0, hours: 0 };

interface Pivot {
  readonly rowKeys: readonly string[];
  readonly columnKeys: readonly string[];
  /** Each cell by `rowKey`, then `columnKey`; a cell no row falls in is left out. */
  readonly cells: ReadonlyMap<string, ReadonlyMap<string, PivotCell>>;
  readonly rowTotals: ReadonlyMap<string, PivotCell>;
  readonly columnTotals: ReadonlyMap<string, PivotCell>;
  readonly total: PivotCell;
}

function plus(cell: PivotCell | undefined, row: RowOutput): PivotCell {
  const before = cell ?? emptyCell;
  return { count: before.count + 1, hours: before.hours + (row.remaining ?? 0) };
}

/** Adds a row to the cell `key` of `cells`. */
function add<Key>(cells: Map<Key, PivotCell>, key: Key, row: RowOutput): void {
  cells.set(key, plus(cells.get(key), row));
}

/** Each row's cell, under its row's key and its column's key, counted. */
function cellsOf(
  rows: readonly RowOutput[],
  down: PivotField,
  across: PivotField,
): Map<string, Map<string, PivotCell>> {
  const cells = new Map<string, Map<string, PivotCell>>();
  for (const row of rows) {
    const rowKey = keyOf(row, down);
    const line = cells.get(rowKey) ?? new Map<string, PivotCell>();
    add(line, keyOf(row, across), row);
    cells.set(rowKey, line);
  }
  return cells;
}

/** The rows counted by one key each. */
function totalsOf(rows: readonly RowOutput[], field: PivotField): Map<string, PivotCell> {
  const totals = new Map<string, PivotCell>();
  for (const row of rows) {
    add(totals, keyOf(row, field), row);
  }
  return totals;
}

/** The rows counted by one field down and another across, each cell's count and remaining hours, with the totals of
 * each row, each column and the whole. */
/** The rows a matrix counts: a stage axis has no row or column for removed work, so its totals leave it out too and
 * the cells add up to them. */
function pivotRows(
  rows: readonly RowOutput[],
  down: PivotField,
  across: PivotField,
): readonly RowOutput[] {
  return down === "stage" || across === "stage"
    ? rows.filter((row) => keyOf(row, "stage") !== noValue)
    : rows;
}

function pivot(all: readonly RowOutput[], down: PivotField, across: PivotField): Pivot {
  const rows = pivotRows(all, down, across);
  const whole = new Map<string, PivotCell>();
  for (const row of rows) {
    add(whole, "", row);
  }
  return {
    cells: cellsOf(rows, down, across),
    columnKeys: keysOf(rows, across),
    columnTotals: totalsOf(rows, across),
    rowKeys: keysOf(rows, down),
    rowTotals: totalsOf(rows, down),
    total: whole.get("") ?? emptyCell,
  };
}

function cellOf(table: Pivot, rowKey: string, columnKey: string): PivotCell {
  return table.cells.get(rowKey)?.get(columnKey) ?? emptyCell;
}

/** A cell of a pivot: the fields down and across, and the keys of its row and column. */
interface CellAt {
  readonly down: PivotField;
  readonly across: PivotField;
  readonly row: string;
  readonly column: string;
}

/** The rows of one cell. */
function cellRows(rows: readonly RowOutput[], at: CellAt): readonly RowOutput[] {
  return rows.filter(
    (row) => keyOf(row, at.down) === at.row && keyOf(row, at.across) === at.column,
  );
}

export {
  boardColumnFieldOf,
  boardColumnFields,
  cellOf,
  cellRows,
  fieldOfGrouping,
  groupingOfField,
  keyLabel,
  keyOf,
  keyQuery,
  keysOf,
  noValue,
  pivot,
  pivotFieldOf,
  pivotFields,
  pivotLabels,
  type BoardColumnField,
  type Pivot,
  type PivotCell,
  type PivotField,
};
