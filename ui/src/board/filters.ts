/* The query that selects one value of one field, in the grammar the server reads (`src/filter.rs`): the target of every
 * link that opens Items filtered by an area, a tag, a state, a type, a priority, a parent or a person. The page never
 * parses a query; it only writes one, quoting a value as the server's own `quote_if_needed` does, so the server reads
 * back exactly the value the link names. */

import type { ItemsSearch } from "#board/search.ts";

/** The fields a link can filter Items by, under the keys the grammar reads. */
const filterFields = [
  "area",
  "assignee",
  "iteration",
  "parent",
  "priority",
  "state",
  "tag",
  "type",
] as const;
type FilterField = (typeof filterFields)[number];

/** Whether a bare value would read back as something else: split at a space or a comma, end the key at a colon, or
 * open a quoted value. */
function needsQuotes(value: string): boolean {
  return value === "" || /[\s:",]/u.test(value) || value.startsWith("'");
}

/** A filter value written so the server reads it back unchanged: bare when it can be, else in double quotes with a
 * backslash and a double quote escaped, the backslash first, as `quote_if_needed` writes it. */
function quoteValue(value: string): string {
  if (!needsQuotes(value)) {
    return value;
  }
  return `"${value.replaceAll("\\", String.raw`\\`).replaceAll('"', String.raw`\"`)}"`;
}

/** The query that selects rows whose `field` is `value`: `assignee:"Avery Chen"`, `tag:urgent`, `priority:1`,
 * `area:Fabrikam\Payments`, `iteration:"Ledger\\Sprint 24"`. A `null` person is `assignee:@none`; a `null` priority
 * is the server's `—`. */
function filterQuery(field: FilterField, value: string | number | null): string {
  if (value === null) {
    return field === "assignee" ? "assignee:@none" : `${field}:—`;
  }
  return `${field}:${quoteValue(String(value))}`;
}

/** Items' search parameters for a query, finished work shown with it when asked, as a link's `search`. */
function itemsSearch(query: string, finished?: boolean): ItemsSearch {
  return finished === true ? { finished: true, query } : { query };
}

export { filterQuery, itemsSearch, quoteValue, type FilterField };
