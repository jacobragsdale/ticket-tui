/* What Items' summary strip counts over the rows a filter matched: each field's values with their counts and remaining
 * hours, the largest few of a long list with the rest as "others", the ages of work in progress by working day, and
 * the query each mark adds when it is clicked. Pure, so the strip only draws it. */

import type { RowOutput } from "#api/client.ts";
import { keyOf, keysOf } from "#board/items-pivot.ts";
import { isOpen } from "#board/rows.ts";
import type { PivotField } from "#board/items-pivot.ts";

interface Tally {
  readonly key: string;
  readonly count: number;
  readonly hours: number;
}

/** Each value of a field among the rows, in the field's reading order, with its rows' count and remaining hours. */
function tally(rows: readonly RowOutput[], field: PivotField): readonly Tally[] {
  const counts = new Map<string, { count: number; hours: number }>();
  for (const row of rows) {
    const key = keyOf(row, field);
    const before = counts.get(key) ?? { count: 0, hours: 0 };
    counts.set(key, { count: before.count + 1, hours: before.hours + (row.remaining ?? 0) });
  }
  return keysOf(rows, field).map((key) => ({
    count: counts.get(key)?.count ?? 0,
    hours: counts.get(key)?.hours ?? 0,
    key,
  }));
}

/** The `top` largest by `by`, largest first, and what the rest add up to. */
function topOf(
  tallies: readonly Tally[],
  top: number,
  by: "count" | "hours" = "count",
): { readonly shown: readonly Tally[]; readonly others: Tally | undefined } {
  const ranked = tallies
    .filter((entry) => entry[by] > 0)
    .toSorted((left, right) => right[by] - left[by]);
  const rest = ranked.slice(top);
  return {
    others:
      rest.length === 0
        ? undefined
        : {
            count: rest.reduce((total, entry) => total + entry.count, 0),
            hours: rest.reduce((total, entry) => total + entry.hours, 0),
            key: "others",
          },
    shown: ranked.slice(0, top),
  };
}

/** The last bucket of the ages, which gathers everything past it. */
const ageCap = 30;

/** Open work in progress by its age in working days, one bucket a day from 0 to 30, the last "30 and more": the age
 * histogram on Items and on Insights. */
function ageBuckets(
  rows: readonly RowOutput[],
): readonly { readonly bucket: number; readonly count: number }[] {
  const counts = Array.from({ length: ageCap + 1 }, () => 0);
  for (const row of rows) {
    if (row.age !== null && isOpen(row)) {
      const at = Math.min(Math.max(row.age, 0), ageCap);
      counts[at] = (counts[at] ?? 0) + 1;
    }
  }
  return counts.map((count, bucket) => ({ bucket, count }));
}

/** The query for work in progress aged `from` to `to` working days, both included; `to` undefined for no end. Values of
 * one field are or'd, so the end is written as an exclusion. */
function ageQuery(from: number, to?: number): string {
  const start = `age:>=${String(from)}`;
  return to === undefined ? start : `${start} -age:>${String(to)}`;
}

export { ageBuckets, ageCap, ageQuery, tally, topOf, type Tally };
