/* How a list or board is shown, beside which rows it holds: the sort, the columns a row shows, the density, how long
 * finished work stays on a board, and the highlight rules that colour rows a query matches. All of it is in the
 * address and in a saved view's `web` part, which the TUI keeps beside its own fields.
 *
 * The columns themselves are in `columns.ts`. A sort is one short string, `age`, `age:asc` or `priority:desc`: a field alone sorts in that field's own direction,
 * which for the orders the page has always had (`changed`, `priority`, `age`, `quiet`, `id`, `title`, `created`) is the
 * direction each had, so a saved view or an old link reads as it always did. */

import type { HighlightOutput, RowOutput } from "#api/client.ts";
import { columnIds, columnLabels } from "#board/columns.ts";
import type { ColumnId } from "#board/columns.ts";
import { leaf } from "#board/rows.ts";

type SortField = ColumnId;
type SortDirection = "asc" | "desc";

interface Sort {
  readonly field: SortField;
  readonly dir: SortDirection;
}

/** The direction a field alone sorts in: the newest, oldest, quietest and largest first, the rest from the start of
 * the alphabet or the lowest number. */
const naturalDirections: Readonly<Record<SortField, SortDirection>> = {
  age: "desc",
  area: "asc",
  assignee: "asc",
  carried: "desc",
  changed: "desc",
  children: "desc",
  code: "asc",
  created: "desc",
  id: "asc",
  parent: "asc",
  priority: "asc",
  quiet: "desc",
  remaining: "desc",
  sprint: "asc",
  state: "asc",
  tags: "asc",
  title: "asc",
  type: "asc",
};

/** The order a list takes when no sort is chosen and the server ranked nothing: the newest change first. */
const defaultSort: Sort = { dir: "desc", field: "changed" };

/** Whether a word names a column, which a sort may be by. */
function isColumn(value: string): value is ColumnId {
  return columnIds.some((id) => id === value);
}

/** A sort from its address form: `age`, `age:asc`, `priority:desc`; `undefined` for anything else. */
function sortOf(value?: unknown): Sort | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const [field = "", dir, ...rest] = value.split(":");
  if (!isColumn(field) || rest.length > 0) {
    return undefined;
  }
  if (dir === undefined) {
    return { dir: naturalDirections[field], field };
  }
  return dir === "asc" || dir === "desc" ? { dir, field } : undefined;
}

/** A sort's address form, the field alone when it sorts in its own direction. */
function sortText(sort: Sort): string {
  return sort.dir === naturalDirections[sort.field] ? sort.field : `${sort.field}:${sort.dir}`;
}

/** A sort's address form checked: the text when it reads as a sort, else `undefined`. */
function sortTextOf(value: unknown): string | undefined {
  const sort = sortOf(value);
  return sort === undefined ? undefined : sortText(sort);
}

/** What a click on a column's header does: sort by it ascending, then descending, then go back to no sort. */
function nextSort(current: Sort | undefined, field: SortField): Sort | undefined {
  if (current?.field !== field) {
    return { dir: "asc", field };
  }
  return current.dir === "asc" ? { dir: "desc", field } : undefined;
}

/** A sort's words, for a header's title and a screen reader. */
function sortLabel(sort: Sort): string {
  return `${columnLabels[sort.field]}, ${sort.dir === "asc" ? "ascending" : "descending"}`;
}

const categoryRank: Readonly<Record<RowOutput["category"], number>> = {
  Completed: 3,
  InProgress: 1,
  Proposed: 0,
  Removed: 4,
  Resolved: 2,
  Unknown: 5,
};

/** How far along the code is, from a branch to merged; no code is no value. */
const codeRank: Readonly<Record<RowOutput["code"], number | null>> = {
  approved: 5,
  branch: 1,
  draft: 2,
  failing: 4,
  merged: 6,
  none: null,
  open: 3,
};

type Key = string | number | null;

/** The value each field sorts a row by; `null` for a row with none, which sorts last whichever the direction. */
const sortKeys: Readonly<Record<SortField, (row: RowOutput) => Key>> = {
  age: (row) => row.age,
  area: (row) => row.area,
  assignee: (row) => row.assignee,
  carried: (row) => row.carried,
  changed: (row) => row.changedAt,
  children: (row) => (row.childrenTotal === 0 ? null : row.childrenDone / row.childrenTotal),
  code: (row) => codeRank[row.code],
  created: (row) => row.createdAt,
  id: (row) => row.id,
  parent: (row) => row.parent,
  priority: (row) => row.priority,
  quiet: (row) => row.quiet,
  remaining: (row) => row.remaining,
  sprint: (row) => leaf(row.iteration),
  state: (row) => `${String(categoryRank[row.category])}${row.state}`,
  tags: (row) => (row.tags.length === 0 ? null : row.tags.join(", ")),
  title: (row) => row.title,
  type: (row) => row.type,
};

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function compareKeys(left: Key, right: Key): number {
  if (typeof left === "number" && typeof right === "number") {
    return left - right;
  }
  return collator.compare(String(left), String(right));
}

/** Rows in a sort's order, rows with no value for its field last in either direction, ties kept in the order they
 * came in. */
function sortRows(rows: readonly RowOutput[], sort: Sort): readonly RowOutput[] {
  const key = sortKeys[sort.field];
  const sign = sort.dir === "asc" ? 1 : -1;
  return rows
    .map((row) => ({ key: key(row), row }))
    .toSorted((left, right) => {
      if (left.key === null || right.key === null) {
        return Number(left.key === null) - Number(right.key === null);
      }
      return sign * compareKeys(left.key, right.key);
    })
    .map((entry) => entry.row);
}

/** The highlight rule that colours a row, the first that matches. */
function toneOf(
  id: number,
  rules: readonly HighlightOutput[],
  highlighted: readonly (readonly number[])[] | undefined,
): HighlightOutput["tone"] | undefined {
  const index = rules.findIndex((_rule, at) => highlighted?.[at]?.includes(id) === true);
  return index === -1 ? undefined : rules[index]?.tone;
}

const tones = ["warning", "destructive", "info", "success"] as const;

function isHighlight(value: unknown): value is HighlightOutput {
  return (
    typeof value === "object" &&
    value !== null &&
    "query" in value &&
    typeof value.query === "string" &&
    "tone" in value &&
    tones.some((tone) => tone === value.tone)
  );
}

/** Highlight rules from the address, where they are JSON; any that do not read are dropped. */
function highlightsOf(value: unknown): readonly HighlightOutput[] {
  if (typeof value !== "string" || value === "") {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((rule): rule is HighlightOutput => isHighlight(rule))
      : [];
  } catch {
    return [];
  }
}

export {
  defaultSort,
  highlightsOf,
  nextSort,
  sortLabel,
  sortOf,
  sortRows,
  sortText,
  sortTextOf,
  toneOf,
  tones,
  type Sort,
  type SortDirection,
  type SortField,
};
