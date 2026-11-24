/* How the Attention page orders and names its entries. */

import type { AttentionEntryOutput } from "#api/client.ts";

/** An entry's key in the page: its subject and reason. */
function keyOf(entry: AttentionEntryOutput): string {
  return `${entry.subject}\u0000${entry.reason}`;
}

function grouped(
  entries: readonly AttentionEntryOutput[],
): readonly [string, readonly AttentionEntryOutput[]][] {
  const groups = new Map<string, AttentionEntryOutput[]>();
  for (const entry of entries) {
    groups.set(entry.person, [...(groups.get(entry.person) ?? []), entry]);
  }
  return [...groups].toSorted(
    ([left], [right]) =>
      (left === "Unassigned" ? 1 : 0) - (right === "Unassigned" ? 1 : 0) ||
      left.localeCompare(right, "en"),
  );
}

/** One line of the list: an item with every reason it is listed for, or a person's own reason. */
interface Line {
  readonly key: string;
  readonly entries: readonly AttentionEntryOutput[];
}

/** A person's entries as lines, an item's reasons on one line, in the order they came. */
function linesOf(entries: readonly AttentionEntryOutput[]): readonly Line[] {
  const lines = new Map<string, AttentionEntryOutput[]>();
  for (const entry of entries) {
    lines.set(entry.subject, [...(lines.get(entry.subject) ?? []), entry]);
  }
  return [...lines].map(([key, list]) => ({ entries: list, key }));
}

export { grouped, keyOf, linesOf, type Line };
