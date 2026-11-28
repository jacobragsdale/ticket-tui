/* What the Inbox page works out from its rows: the kinds of change it filters by and their counts, each row's changes
 * as readable pieces, who made them, the days the rows fall on, and the category of a state, for its dot. */

import type {
  InboxRowOutput,
  ItemChangeOutput as ChangeOutput,
  RowOutput,
  TypeStatesOutput,
} from "#api/client.ts";

/** The kinds of change the Inbox filters by: a pull request's opening and closing are one kind. */
const changeKinds = ["state", "assigned", "sprint", "comments", "pr"] as const;
type ChangeKind = (typeof changeKinds)[number];

const changeKindLabels: Readonly<Record<ChangeKind, string>> = {
  assigned: "Assignments",
  comments: "Comments",
  pr: "Pull requests",
  sprint: "Sprint moves",
  state: "State moves",
};

function kindOf(change: ChangeOutput): ChangeKind {
  return change.kind === "prOpened" || change.kind === "prClosed" ? "pr" : change.kind;
}

function changeKindOf(raw: unknown): ChangeKind | undefined {
  return changeKinds.find((kind) => kind === raw);
}

/** The Inbox's filters: unread rows only, and rows with a change of one kind. */
interface InboxFilter {
  readonly unread: boolean;
  readonly kind: ChangeKind | undefined;
}

function rowMatches(row: InboxRowOutput, filter: InboxFilter): boolean {
  return (
    (!filter.unread || row.unread) &&
    (filter.kind === undefined || row.changes.some((change) => kindOf(change) === filter.kind))
  );
}

/** How many rows hold a change of each kind, under the unread filter. */
function kindCounts(
  rows: readonly InboxRowOutput[],
  unread: boolean,
): Readonly<Record<ChangeKind, number>> {
  const shown = rows.filter((row) => !unread || row.unread);
  const count = (kind: ChangeKind): number =>
    shown.filter((row) => row.changes.some((change) => kindOf(change) === kind)).length;
  return {
    assigned: count("assigned"),
    comments: count("comments"),
    pr: count("pr"),
    sprint: count("sprint"),
    state: count("state"),
  };
}

/** One readable piece of a row's changes: a state move from its first state to its last, the latest assignment or
 * sprint, the comments added, a pull request opened, merged or abandoned. */
type ChangePiece =
  | { readonly kind: "state"; readonly path: readonly string[] }
  | { readonly kind: "assigned"; readonly to: string | null }
  | { readonly kind: "sprint"; readonly to: string }
  | { readonly kind: "comments"; readonly count: number }
  | {
      readonly kind: "pr";
      readonly what: "opened" | "merged" | "abandoned";
      /** The pull request's title, for a title attribute; never shown as the row's text. */
      readonly title: string;
    };

/** `To Do → Doing` as its two states. */
function stateMove(text: string): { readonly from: string; readonly to: string } {
  const [from = "", to = ""] = text.split(" → ");
  return { from, to };
}

function prPiece(change: ChangeOutput): ChangePiece {
  if (change.kind === "prOpened") {
    return { kind: "pr", title: change.text, what: "opened" };
  }
  const merged = change.text.startsWith("merged: ");
  return {
    kind: "pr",
    title: change.text.replace(/^(?:merged|abandoned): /u, ""),
    what: merged ? "merged" : "abandoned",
  };
}

/** A change folded into the piece of its kind so far: a state move keeps its first state, comments add up, the rest
 * take the latest. */
function folded(change: ChangeOutput, before: ChangePiece | undefined): ChangePiece {
  if (change.kind === "state") {
    const { from, to } = stateMove(change.text);
    return { kind: "state", path: [...(before?.kind === "state" ? before.path : [from]), to] };
  }
  if (change.kind === "comments") {
    return {
      count: (before?.kind === "comments" ? before.count : 0) + Number(change.text),
      kind: "comments",
    };
  }
  if (change.kind === "assigned") {
    return { kind: "assigned", to: change.text === "nobody" ? null : change.text };
  }
  if (change.kind === "sprint") {
    return { kind: "sprint", to: change.text };
  }
  return prPiece(change);
}

/** A row's changes as pieces, in the order each kind last changed: state moves folded into one path from the first
 * state through each it moved to, comments added up, the latest assignment and sprint move, and the pull request's latest news. */
function piecesOf(changes: readonly ChangeOutput[]): readonly ChangePiece[] {
  const byKind = new Map<ChangeKind, ChangePiece>();
  for (const change of changes) {
    const kind = kindOf(change);
    const before = byKind.get(kind);
    // Deleting first moves the kind to the end, where its latest change puts it.
    byKind.delete(kind);
    byKind.set(kind, folded(change, before));
  }
  return [...byKind.values()];
}

/** Who made a row's changes, each once, the latest first; changes nobody made (a pull request closing) left out. */
function changedBy(changes: readonly ChangeOutput[]): readonly string[] {
  return [
    ...new Set(changes.toReversed().flatMap((change) => (change.by === null ? [] : [change.by]))),
  ];
}

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** A day's heading: Today, Yesterday, else `Tue 24 Nov`. */
function dayLabel(day: Temporal.PlainDate, today: Temporal.PlainDate): string {
  const back = day.until(today, { largestUnit: "days" }).days;
  if (back === 0) {
    return "Today";
  }
  if (back === 1) {
    return "Yesterday";
  }
  return `${weekdays[day.dayOfWeek - 1] ?? ""} ${String(day.day)} ${months[day.month - 1] ?? ""}`;
}

/** Rows grouped by the day of their latest change in the zone given, newest day first, each day in the rows' order. */
function byDay(
  rows: readonly InboxRowOutput[],
  now: string,
  zone: string,
): readonly {
  readonly key: string;
  readonly label: string;
  readonly rows: readonly InboxRowOutput[];
}[] {
  const dayOf = (at: string): Temporal.PlainDate =>
    Temporal.Instant.from(at).toZonedDateTimeISO(zone).toPlainDate();
  const today = dayOf(now);
  const days = new Map<string, InboxRowOutput[]>();
  for (const row of rows) {
    const key = dayOf(row.latest).toString();
    days.set(key, [...(days.get(key) ?? []), row]);
  }
  return [...days]
    .toSorted(([left], [right]) => right.localeCompare(left))
    .map(([key, list]) => ({
      key,
      label: dayLabel(Temporal.PlainDate.from(key), today),
      rows: list,
    }));
}

/** A state's category, by the item's type when the page holds its row, else by the first type with a state of that
 * name. */
function categoryOf(
  states: readonly TypeStatesOutput[],
  type: string | undefined,
  name: string,
): RowOutput["category"] {
  const find = (entry: TypeStatesOutput): RowOutput["category"] | undefined =>
    entry.states.find((state) => state.name === name)?.category;
  const own = states.find((entry) => entry.type === type);
  return (
    (own === undefined ? undefined : find(own)) ??
    states.flatMap((entry) => find(entry) ?? [])[0] ??
    "Unknown"
  );
}

export {
  byDay,
  categoryOf,
  changeKindLabels,
  changeKindOf,
  changeKinds,
  changedBy,
  kindCounts,
  piecesOf,
  rowMatches,
  stateMove,
  type ChangeKind,
  type ChangePiece,
  type InboxFilter,
};
