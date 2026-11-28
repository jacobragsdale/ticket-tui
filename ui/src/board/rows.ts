/* What the page does with rows the server has drawn: the workflow columns a board shows, the fields a list or board
 * groups by, the order rows are listed in, and the TUI's built-in views. Nothing here decides what a row means: the
 * server sends each row's category and code chip, and which rows a query matches. */

import type { RowOutput, TypeStatesOutput } from "#api/client.ts";

/** A board's columns, by state category, the same in every area whatever its process calls its states. In review is
 * work in progress with an open pull request linked. */
const workflow = [
  { id: "todo", title: "To do" },
  { id: "doing", title: "Doing" },
  { id: "review", title: "In review" },
  { id: "done", title: "Done" },
] as const;

type WorkflowColumn = (typeof workflow)[number]["id"];

const inReview: ReadonlySet<string> = new Set(["approved", "draft", "failing", "open"]);

/** The column each category goes to; work in progress splits between Doing and In review. */
const columnsByCategory: Readonly<Record<RowOutput["category"], WorkflowColumn | undefined>> = {
  Completed: "done",
  InProgress: "doing",
  Proposed: "todo",
  Removed: undefined,
  Resolved: "doing",
  Unknown: "todo",
};

/** The workflow column a row sits in, or `undefined` for removed work. */
function columnOf(row: RowOutput): WorkflowColumn | undefined {
  const column = columnsByCategory[row.category];
  return column === "doing" && inReview.has(row.code) ? "review" : column;
}

const groupings = [
  "none",
  "state",
  "assignee",
  "area",
  "iteration",
  "type",
  "priority",
  "stage",
  "parent",
  "tag",
] as const;
type Grouping = (typeof groupings)[number];

const groupingLabels: Readonly<Record<Grouping, string>> = {
  area: "Area",
  assignee: "Assignee",
  iteration: "Sprint",
  none: "No grouping",
  parent: "Parent",
  priority: "Priority",
  stage: "Stage",
  state: "State",
  tag: "Tag",
  type: "Type",
};

/** The last segment of an area or iteration path. */
function leaf(path: string): string {
  return path.split(/[\\/]/u).at(-1) ?? path;
}

/** The groups a row falls in under each grouping, by key: one, except by tag, where a row is in each of its tags'
 * groups, or in "No tags". An area or a sprint is keyed by its whole path, since two teams may each have a "Sprint 24";
 * its group is labelled with the path's last segment. */
const groupNames: Readonly<Record<Grouping, (row: RowOutput) => readonly string[]>> = {
  area: (row) => [row.area],
  assignee: (row) => [row.assignee ?? "Unassigned"],
  iteration: (row) => [row.iteration],
  none: () => [""],
  parent: (row) => [row.parent === null ? "No parent" : String(row.parent)],
  priority: (row) => [row.priority === null ? "No priority" : `P${String(row.priority)}`],
  stage: (row) => {
    const column = columnOf(row);
    return [workflow.find((entry) => entry.id === column)?.title ?? "Removed"];
  },
  state: (row) => [row.state],
  tag: (row) => (row.tags.length === 0 ? ["No tags"] : row.tags),
  type: (row) => [row.type],
};

function groupsOfRow(row: RowOutput, grouping: Grouping): readonly string[] {
  return groupNames[grouping](row);
}

const categoryOrder: Readonly<Record<RowOutput["category"], number>> = {
  Completed: 3,
  InProgress: 1,
  Proposed: 0,
  Removed: 4,
  Resolved: 2,
  Unknown: 5,
};

const emptyGroups: ReadonlySet<string> = new Set([
  "",
  "No parent",
  "No priority",
  "No tags",
  "Unassigned",
]);

/** Whether a group is the one of rows with no value, which reads last. */
function last(name: string): number {
  return emptyGroups.has(name) ? 1 : 0;
}

/** The workflow's order of a stage's title, for grouping by stage. */
function stageRank(name: string): string {
  const at = workflow.findIndex((entry) => entry.title === name);
  return String(at === -1 ? workflow.length : at);
}

/** What a group is called: an area's or a sprint's last segment, else its key. */
function groupLabel(grouping: Grouping, key: string): string {
  return grouping === "area" || grouping === "iteration" ? leaf(key) : key;
}

/** Names that end in numbers in their numbers' order: "Sprint 9" before "Sprint 10". */
const byName = new Intl.Collator("en", { numeric: true });

/** Rows grouped, groups in a reading order: states and stages by workflow, priorities by number, the rest by label with
 * the empty group last. Rows keep the order they came in; by tag, a row with several tags is in each of their groups.
 * `name` is the group's key, `label` what it is called. */
function grouped(
  rows: readonly RowOutput[],
  grouping: Grouping,
): readonly {
  readonly name: string;
  readonly label: string;
  readonly rows: readonly RowOutput[];
}[] {
  const groups = new Map<string, RowOutput[]>();
  for (const row of rows) {
    for (const name of groupsOfRow(row, grouping)) {
      const members = groups.get(name);
      if (members === undefined) {
        groups.set(name, [row]);
      } else {
        members.push(row);
      }
    }
  }
  const rank = (name: string, sample: RowOutput | undefined): string => {
    if (grouping === "stage") {
      return stageRank(name);
    }
    return grouping === "state" && sample !== undefined
      ? `${String(categoryOrder[sample.category])}${name}`
      : groupLabel(grouping, name);
  };
  return [...groups]
    .map(([name, members]) => ({
      label: groupLabel(grouping, name),
      last: last(name),
      name,
      rank: rank(name, members[0]),
      rows: members,
    }))
    .toSorted(
      (left, right) =>
        left.last - right.last ||
        byName.compare(left.rank, right.rank) ||
        byName.compare(left.name, right.name),
    );
}

/** The newest change first, as the CLI lists rows when nothing ranks them. */
function byRecency(rows: readonly RowOutput[]): readonly RowOutput[] {
  return rows.toSorted((left, right) => right.changedAt.localeCompare(left.changedAt));
}

/** The TUI's built-in views, by name: each is a query in the grammar the TUI reads. */
const builtInViews = [
  { name: "Mine", query: "assignee:@me" },
  { name: "Unassigned", query: "assignee:@none" },
  { name: "Doing", query: "state:doing" },
  { name: "Stale", query: "changed:>14d state:@open" },
  { name: "Current sprint", query: "iteration:@current" },
  { name: "Leftovers", query: "iteration:@past state:@open" },
  { name: "Backlog", query: "iteration:@backlog" },
] as const;

/** A person's initials, for a card that has no room for the name. */
function initials(name: string): string {
  return name
    .split(/[\s.@]+/u)
    .filter((part) => part !== "")
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

/** Quiet working days from which a card fades, as the server's quiet rule counts them. */
const quietFrom = 5;

/** A state's category, by the item's type when it is known and lists the state, else by the first type with a state of
 * that name, else `Unknown`. */
function stateCategory(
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

/** Whether a row is open work: neither finished nor removed. */
function isOpen(row: RowOutput): boolean {
  return row.category !== "Completed" && row.category !== "Removed";
}

/** Whether a card has gone quiet enough to fade: in progress, and nothing meaningful for five working days. */
function faded(row: RowOutput): boolean {
  return row.age !== null && row.quiet !== null && row.quiet >= quietFrom;
}

const percent = 100;

/** A part's share of a whole as a width, `40%`, for a bar's `--fill`: none for an empty whole, at most the whole. */
function shareOf(part: number, whole: number): string {
  const share = whole <= 0 ? 0 : Math.min(percent, Math.trunc((part * percent) / whole));
  return `${String(share)}%`;
}

export {
  shareOf,
  builtInViews,
  faded,
  quietFrom,
  byRecency,
  columnOf,
  grouped,
  groupingLabels,
  groupings,
  initials,
  isOpen,
  leaf,
  stateCategory,
  workflow,
  type Grouping,
  type WorkflowColumn,
};
