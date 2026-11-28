/* What a mark of Items' figures (the summary strip, the matrix's headings and cells) narrows the query to. The server
 * ORs a field's values, so where the query already holds a value of one of the mark's fields its tokens would widen
 * the query instead of narrowing it: then the mark's rows go by their ids, which is exactly what it counts. */

import type { ChipOutput, RowOutput } from "#api/client.ts";
import { canonical, withToken } from "#board/items-filter.ts";
import { keyOf, keyQuery } from "#board/items-pivot.ts";
import type { PivotField } from "#board/items-pivot.ts";

/** A mark's tokens, the query fields they are of, and the ids of the rows it counts. */
interface Narrowing {
  readonly tokens: string;
  readonly fields: readonly string[];
  readonly ids: readonly number[];
}

/** The query narrowed to a mark's rows: its tokens added, or its rows' ids where its tokens would widen it. */
function narrowed(query: string, chips: readonly ChipOutput[], narrowing: Narrowing): string {
  const widens = chips.some(
    (chip) =>
      !chip.label.startsWith("-") &&
      narrowing.fields.includes(canonical(chip.label.split(":", 1)[0] ?? "")),
  );
  return withToken(
    query,
    widens && narrowing.ids.length > 0 ? `id:${narrowing.ids.join(",")}` : narrowing.tokens,
  );
}

/** The query fields a pivot field's tokens are of: a stage is states and code chips. */
const queryFields: Readonly<Record<PivotField, readonly string[]>> = {
  area: ["area"],
  assignee: ["assignee"],
  priority: ["priority"],
  sprint: ["iteration"],
  stage: ["state", "code"],
  state: ["state"],
  type: ["type"],
};

/** A key's rows: `keyQuery`'s tokens, their fields, and the rows' ids. */
function keyNarrowing(field: PivotField, key: string, rows: readonly RowOutput[]): Narrowing {
  return {
    fields: queryFields[field],
    ids: rows.filter((row) => keyOf(row, field) === key).map((row) => row.id),
    tokens: keyQuery(field, key, rows),
  };
}

/** A matrix cell's rows: its row's and its column's tokens together, and the rows in both. */
function bothOf(row: Narrowing, column: Narrowing): Narrowing {
  const inColumn = new Set(column.ids);
  return {
    fields: [...row.fields, ...column.fields],
    ids: row.ids.filter((id) => inColumn.has(id)),
    tokens: `${row.tokens} ${column.tokens}`,
  };
}

export { bothOf, keyNarrowing, narrowed, type Narrowing };
