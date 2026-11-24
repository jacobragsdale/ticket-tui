/* How a list or board is shown, beside which rows it holds: the order, the fields a row shows, the density, how long
 * finished work stays on a board, and the highlight rules that colour rows a query matches. All of it is in the
 * address and in a saved view's `web` part, which the TUI keeps beside its own fields. */

import type { HighlightOutput, RowOutput } from "#api/client.ts";

const orders = ["changed", "priority", "age", "quiet", "id", "title", "created"] as const;
type Order = (typeof orders)[number];

const orderLabels: Readonly<Record<Order, string>> = {
  age: "Age, oldest first",
  changed: "Changed, newest first",
  created: "Created, newest first",
  id: "ID",
  priority: "Priority",
  quiet: "Quiet, longest first",
  title: "Title",
};

/** What each order compares: a lower answer first. */
const comparers: Readonly<Record<Order, (left: RowOutput, right: RowOutput) => number>> = {
  age: (left, right) => (right.age ?? -1) - (left.age ?? -1),
  changed: (left, right) => right.changedAt.localeCompare(left.changedAt),
  created: (left, right) => right.createdAt.localeCompare(left.createdAt),
  id: (left, right) => left.id - right.id,
  priority: (left, right) =>
    (left.priority ?? Number.MAX_SAFE_INTEGER) - (right.priority ?? Number.MAX_SAFE_INTEGER),
  quiet: (left, right) => (right.quiet ?? -1) - (left.quiet ?? -1),
  title: (left, right) => left.title.localeCompare(right.title, "en"),
};

function ordered(rows: readonly RowOutput[], order: Order): readonly RowOutput[] {
  return rows.toSorted(comparers[order]);
}

function orderOf(value: unknown): Order | undefined {
  return orders.find((entry) => entry === value);
}

/** The fields a list row can show beside its id and title. */
const fieldChoices = [
  "state",
  "priority",
  "code",
  "signals",
  "assignee",
  "sprint",
  "area",
  "tags",
] as const;
type ShownField = (typeof fieldChoices)[number];
const defaultFields: readonly ShownField[] = [
  "state",
  "priority",
  "code",
  "signals",
  "assignee",
  "sprint",
];

function fieldsOf(value: unknown): readonly ShownField[] | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  return value.split(",").flatMap((name) => fieldChoices.filter((choice) => choice === name));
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
  defaultFields,
  fieldChoices,
  fieldsOf,
  highlightsOf,
  orderLabels,
  orderOf,
  ordered,
  orders,
  toneOf,
  tones,
  type Order,
  type ShownField,
};
