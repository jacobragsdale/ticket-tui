/* The jump dialog's search and its open state. The search is literal, as the board's search is everywhere: a number
 * matches work item ids that start with it, words match titles that hold every one of them, and nothing is fuzzy.
 * One pass over the rows per keystroke, over titles lowered once per snapshot, so 5,000 rows stay instant; only the
 * best few are drawn. The dialog's open state is jump-open.ts, which the shell loads at once; this loads with the
 * dialog's content. */

import type { IterationOutput, RowOutput } from "#api/client.ts";

/** A row ready to be searched: its id as text and its title in lower case. */
interface Searchable {
  readonly row: RowOutput;
  readonly id: string;
  readonly title: string;
  readonly finished: boolean;
}

/** How many work items the dialog draws for a search. */
const itemLimit = 12;

function searchable(rows: readonly RowOutput[]): readonly Searchable[] {
  return rows.map((row) => ({
    finished: row.category === "Completed" || row.category === "Removed",
    id: String(row.id),
    row,
    title: row.title.toLowerCase(),
  }));
}

/** The words of a search, lower case, a leading `#` dropped. */
function wordsOf(query: string): readonly string[] {
  return query
    .trim()
    .toLowerCase()
    .replace(/^#/u, "")
    .split(/\s+/u)
    .filter((word) => word !== "");
}

/** How well a row matches, lower first: its id exactly, its id's start, a title that starts with the first word,
 * then any title holding every word; `undefined` when it does not match. */
const ranks = { anyTitle: 3, exactId: 0, idStart: 1, titleStart: 2 } as const;

function rankOf(entry: Searchable, words: readonly string[]): number | undefined {
  const [first = ""] = words;
  if (words.length === 1 && entry.id === first) {
    return ranks.exactId;
  }
  if (words.length === 1 && entry.id.startsWith(first)) {
    return ranks.idStart;
  }
  if (!words.every((word) => entry.title.includes(word))) {
    return undefined;
  }
  return entry.title.startsWith(first) ? ranks.titleStart : ranks.anyTitle;
}

/** The best work items for `query`: unfinished before finished, then by how well they match, then the newest change
 * first, at most `limit`. */
function matchItems(
  entries: readonly Searchable[],
  query: string,
  limit = itemLimit,
): readonly RowOutput[] {
  const words = wordsOf(query);
  if (words.length === 0) {
    return [];
  }
  const found: { readonly entry: Searchable; readonly rank: number }[] = [];
  for (const entry of entries) {
    const rank = rankOf(entry, words);
    if (rank !== undefined) {
      found.push({ entry, rank });
    }
  }
  return found
    .toSorted(
      (left, right) =>
        Number(left.entry.finished) - Number(right.entry.finished) ||
        left.rank - right.rank ||
        right.entry.row.changedAt.localeCompare(left.entry.row.changedAt),
    )
    .slice(0, limit)
    .map((match) => match.entry.row);
}

/** Whether `text` holds every word of `query`, case aside; an empty query matches everything. */
function holds(text: string, query: string): boolean {
  const lowered = text.toLowerCase();
  return wordsOf(query).every((word) => lowered.includes(word));
}

const bucketOrder: Readonly<Record<string, number>> = { current: 0, future: 1, past: 2 };

/** The sprints with dates, the current first, then the coming ones soonest first, then the past newest first. */
function sprintsInOrder(iterations: readonly IterationOutput[]): readonly IterationOutput[] {
  return iterations
    .filter((iteration) => iteration.start !== null && iteration.bucket !== null)
    .toSorted((left, right) => {
      const byBucket =
        (bucketOrder[left.bucket ?? ""] ?? 0) - (bucketOrder[right.bucket ?? ""] ?? 0);
      const byStart = (left.start ?? "").localeCompare(right.start ?? "");
      return byBucket || (left.bucket === "past" ? -byStart : byStart);
    });
}

export { holds, matchItems, searchable, sprintsInOrder, wordsOf, type Searchable };
