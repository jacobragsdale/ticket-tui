/* How the Attention page orders, names, counts and filters its entries: by person or by reason, each reason's count
 * and each person's, the filters the address holds, and each reason as a short chip with its tone. */

import type { AttentionEntryOutput } from "#api/client.ts";

type Reason = AttentionEntryOutput["reason"];
type Status = AttentionEntryOutput["status"];

/** An entry's key in the page: its subject and reason. */
function keyOf(entry: AttentionEntryOutput): string {
  return `${entry.subject}\u0000${entry.reason}`;
}

/** Entries by person, alphabetical, Unassigned last. */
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

/** The reasons in the order the page lists them: the item's own, worst first, then the person's. */
const reasons: readonly Reason[] = [
  "stuck",
  "blocked",
  "review",
  "quiet",
  "untouched",
  "carried",
  "unowned",
  "unplanned",
  "overLimit",
  "idle",
];

const reasonLabels: Readonly<Record<Reason, string>> = {
  blocked: "Blocked",
  carried: "Carried",
  idle: "Idle",
  overLimit: "Over limit",
  quiet: "Quiet",
  review: "Review waiting",
  stuck: "Stuck",
  unowned: "Unowned",
  unplanned: "Unplanned",
  untouched: "Never touched",
};

function reasonOf(raw: unknown): Reason | undefined {
  return reasons.find((reason) => reason === raw);
}

/** Whether an entry is about a person rather than an item: over the limit, or idle. */
function personal(entry: AttentionEntryOutput): boolean {
  return entry.item === null;
}

/** The filters the address holds; each narrows the list, and none set is everything open. */
interface AttentionFilter {
  /** The entries' status, or every status. */
  readonly status: Status | undefined;
  readonly reason: Reason | undefined;
  readonly person: string | undefined;
}

function matches(entry: AttentionEntryOutput, filter: AttentionFilter): boolean {
  return (
    (filter.status === undefined || entry.status === filter.status) &&
    (filter.person === undefined || entry.person === filter.person)
  );
}

/** The lines the filters leave, each with every reason of its subject in that status, a line kept when any of its
 * reasons is the one asked for. */
function filteredLines(
  entries: readonly AttentionEntryOutput[],
  filter: AttentionFilter,
): readonly Line[] {
  return linesOf(entries.filter((entry) => matches(entry, filter))).filter(
    (line) =>
      filter.reason === undefined || line.entries.some((entry) => entry.reason === filter.reason),
  );
}

/** How many entries hold each reason, in the page's order, under the status and person filters. */
function reasonCounts(
  entries: readonly AttentionEntryOutput[],
  filter: AttentionFilter,
): readonly { readonly reason: Reason; readonly count: number }[] {
  const shown = entries.filter((entry) => matches(entry, filter));
  return reasons.map((reason) => ({
    count: shown.filter((entry) => entry.reason === reason).length,
    reason,
  }));
}

/** How many lines each person has under the status and reason filters, alphabetical, Unassigned last. */
function personCounts(
  entries: readonly AttentionEntryOutput[],
  filter: AttentionFilter,
): readonly { readonly person: string; readonly count: number }[] {
  const lines = filteredLines(entries, { ...filter, person: undefined });
  return grouped(lines.flatMap((line) => line.entries.slice(0, 1))).map(([person, list]) => ({
    count: list.length,
    person,
  }));
}

/** How many lines each status holds, under no other filter. */
function statusCounts(entries: readonly AttentionEntryOutput[]): Readonly<Record<Status, number>> {
  const count = (status: Status): number =>
    new Set(entries.filter((entry) => entry.status === status).map((entry) => entry.subject)).size;
  return { acked: count("acked"), open: count("open"), snoozed: count("snoozed") };
}

/** A group of lines as the page shows it: a person's, or a reason's. */
interface LineGroup {
  readonly key: string;
  /** The person's name, or `undefined` for a reason's group. */
  readonly person: string | undefined;
  readonly reason: Reason | undefined;
  readonly lines: readonly Line[];
}

/** The lines grouped by person (Unassigned last) or by reason (in the page's order). A line with two reasons sits
 * under each when grouped by reason, its key telling the two apart. */
function groupLines(lines: readonly Line[], by: "person" | "reason"): readonly LineGroup[] {
  if (by === "person") {
    const people = new Map<string, Line[]>();
    for (const line of lines) {
      const person = line.entries[0]?.person ?? "Unassigned";
      people.set(person, [...(people.get(person) ?? []), line]);
    }
    return grouped(lines.flatMap((line) => line.entries.slice(0, 1))).map(([person]) => ({
      key: person,
      lines: people.get(person) ?? [],
      person,
      reason: undefined,
    }));
  }
  return reasons.flatMap((reason) => {
    const held = lines
      .filter((line) => line.entries.some((entry) => entry.reason === reason))
      .map((line) => ({ entries: line.entries, key: `${reason}\u0000${line.key}` }));
    return held.length === 0 ? [] : [{ key: reason, lines: held, person: undefined, reason }];
  });
}

/** The line to choose once the chosen one has left the list, as acknowledging or snoozing it does: the one shown next
 * after where it stood, else the one before, read from the list as it would be with every status in it. */
function followingLine(
  list: {
    readonly entries: readonly AttentionEntryOutput[];
    readonly filter: AttentionFilter;
    readonly by: "person" | "reason";
  },
  key: string,
  shown: readonly Line[],
): Line | undefined {
  const { entries, filter, by } = list;
  const keys = groupLines(filteredLines(entries, { ...filter, status: undefined }), by).flatMap(
    (group) => group.lines.map((line) => line.key),
  );
  const at = keys.indexOf(key);
  const listed = new Set(shown.map((line) => line.key));
  const next =
    at === -1
      ? undefined
      : (keys.slice(at + 1).find((other) => listed.has(other)) ??
        keys.slice(0, at).findLast((other) => listed.has(other)));
  return shown.find((line) => line.key === next);
}

/** A chip's tone: destructive for what is stuck, blocked or failing, warning for what has slipped, quiet for the rest. */
type ChipTone = "destructive" | "warning" | "quiet";

interface Chip {
  readonly text: string;
  readonly tone: ChipTone;
  /** The reason in full words, as the server writes it. */
  readonly title: string;
}

/** The first whole number in a label: 10 in "Stuck 10d (past the 85th percentile, 9d)". */
function firstNumber(label: string): string {
  return /\d+/u.exec(label)?.[0] ?? "";
}

function withDays(word: string, label: string): string {
  const days = firstNumber(label);
  return days === "" ? word : `${word} ${days}d`;
}

/** A reason as a short chip: "Stuck 10d", "PR failing", "Quiet 5d", "No sprint", with the server's words in its
 * title. */
function chipOf(entry: AttentionEntryOutput): Chip {
  const { label } = entry;
  const failing = entry.reason === "review" && /failing/iu.test(label);
  const texts: Readonly<Record<Reason, string>> = {
    blocked: "Blocked",
    carried: `Carried ${firstNumber(label)}×`,
    idle: label,
    overLimit: label,
    quiet: withDays("Quiet", label),
    review: failing ? "PR failing" : withDays("Review", label),
    stuck: withDays("Stuck", label),
    unowned: "Unowned",
    unplanned: "No sprint",
    untouched: withDays("Untouched", label),
  };
  const tones: Readonly<Record<Reason, ChipTone>> = {
    blocked: "destructive",
    carried: "warning",
    idle: "quiet",
    overLimit: "warning",
    quiet: "warning",
    review: failing ? "destructive" : "warning",
    stuck: "destructive",
    unowned: "warning",
    unplanned: "quiet",
    untouched: "warning",
  };
  return { text: texts[entry.reason], title: label, tone: tones[entry.reason] };
}

export {
  chipOf,
  filteredLines,
  followingLine,
  groupLines,
  grouped,
  keyOf,
  linesOf,
  personal,
  personCounts,
  reasonCounts,
  reasonLabels,
  reasonOf,
  reasons,
  statusCounts,
  type AttentionFilter,
  type Chip,
  type ChipTone,
  type Line,
  type LineGroup,
  type Reason,
  type Status,
};
