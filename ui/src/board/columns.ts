/* The columns a row table can show, their names, the ones it shows unless told otherwise, the address's form of a
 * list of them, and the grouping a column stands for. A list saved before the table had columns still reads as it
 * did. */

import type { Grouping } from "#board/rows.ts";

/** Every column a row table can show, in the order it shows them; the title is always shown. */
const columnIds = [
  "id",
  "type",
  "title",
  "state",
  "priority",
  "assignee",
  "sprint",
  "area",
  "tags",
  "code",
  "age",
  "quiet",
  "carried",
  "children",
  "remaining",
  "changed",
  "created",
  "parent",
] as const;
type ColumnId = (typeof columnIds)[number];

const columnLabels: Readonly<Record<ColumnId, string>> = {
  age: "Age",
  area: "Area",
  assignee: "Assignee",
  carried: "Carried",
  changed: "Changed",
  children: "Children",
  code: "Code",
  created: "Created",
  id: "ID",
  parent: "Parent",
  priority: "Priority",
  quiet: "Quiet",
  remaining: "Remaining",
  sprint: "Sprint",
  state: "State",
  tags: "Tags",
  title: "Title",
  type: "Type",
};

/** The columns a table shows unless told otherwise. */
const defaultColumns: readonly ColumnId[] = [
  "id",
  "title",
  "state",
  "priority",
  "assignee",
  "sprint",
  "code",
  "age",
  "quiet",
  "carried",
];

/** The columns of a list of one person's work, which leaves out the assignee, as Today and a person's page show. */
const ownColumns: readonly ColumnId[] = defaultColumns.filter((id) => id !== "assignee");

/** The names a list of fields held before the table had columns: `signals` stood for age, quiet and carried, and the
 * id was always shown, so a list of these names alone is an old one and keeps its id. */
const oldFields: ReadonlySet<string> = new Set([
  "state",
  "priority",
  "code",
  "signals",
  "assignee",
  "sprint",
  "area",
  "tags",
]);

/** The columns a comma-separated list names, in the table's order, the title always among them; `undefined` for no
 * list. An old list, from before the table, keeps its id and reads `signals` as age, quiet and carried. */
function columnsOf(value?: unknown): readonly ColumnId[] | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const names = value.split(",").filter((name) => name !== "");
  const old = names.every((name) => oldFields.has(name));
  const named = new Set([
    "title",
    ...(old ? ["id"] : []),
    ...names.flatMap((name) => (name === "signals" ? ["age", "quiet", "carried"] : [name])),
  ]);
  return columnIds.filter((id) => named.has(id));
}

/** The address's form of a list of columns, in the table's order, the title among them. */
function columnsText(columns: readonly ColumnId[]): string {
  return columnIds.filter((id) => id === "title" || columns.includes(id)).join(",");
}

/** The columns shown, in the table's order, the title always among them. */
function shownColumns(shown: readonly ColumnId[]): readonly ColumnId[] {
  return columnIds.filter((id) => id === "title" || shown.includes(id));
}

/** The columns a table can group its rows by, and the grouping each stands for. */
const columnGroupings: Partial<Readonly<Record<ColumnId, Grouping>>> = {
  area: "area",
  assignee: "assignee",
  priority: "priority",
  sprint: "iteration",
  state: "state",
  type: "type",
};

/** The grouping a column stands for, or `undefined` when rows cannot be grouped by it. */
function columnGrouping(id: ColumnId): Grouping | undefined {
  return columnGroupings[id];
}

export {
  columnGrouping,
  columnIds,
  columnLabels,
  columnsOf,
  columnsText,
  defaultColumns,
  ownColumns,
  shownColumns,
  type ColumnId,
};
