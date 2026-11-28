/* Today's own work, as the page lists and counts it: my open work in the sections of the plan's order (blocked, in
 * progress oldest first, this sprint not started, other active, no sprint, later sprints, and the epics and features I
 * own), each with the query that lists the same rows in Items, and the figures on the tiles above them. Work in
 * progress is real work only: an Epic, a Feature or an Initiative holds work rather than being worked, so it has no
 * age and is never in progress, as the server's `is:started` and its signals treat it. */

import type { RowOutput, SnapshotOutput } from "#api/client.ts";
import { columnOf, byRecency } from "#board/rows.ts";

/** The work item types that hold other work, as `src/signals.rs` names them. */
const containerTypes = ["Epic", "Feature", "Initiative"] as const;

function isContainer(row: RowOutput): boolean {
  return containerTypes.some((type) => type.toLowerCase() === row.type.toLowerCase());
}

/** Whether a row is open work: neither finished nor removed. */
function isOpen(row: RowOutput): boolean {
  return row.category !== "Completed" && row.category !== "Removed";
}

/** Whether open work has started, as `is:started` reads it: it has an age, which a container never has. */
function isStarted(row: RowOutput): boolean {
  return row.age !== null;
}

type SectionKey =
  | "blocked"
  | "progress"
  | "sprint"
  | "active"
  | "unplanned"
  | "later"
  | "containers";

interface Section {
  readonly key: SectionKey;
  readonly title: string;
  /** The query that lists the same rows in Items. */
  readonly query: string;
  readonly note?: string;
  /** Whether the section starts folded. */
  readonly collapsed?: boolean;
  readonly rows: readonly RowOutput[];
}

const mine = "assignee:@me state:@open";
const notStarted = "-is:started -is:blocked -type:Epic,Feature,Initiative";

/** My open rows. */
function myOpenRows(snapshot: SnapshotOutput): readonly RowOutput[] {
  const { me } = snapshot;
  return me === null ? [] : snapshot.rows.filter((row) => row.assignee === me && isOpen(row));
}

/** Each iteration path's place against today: current, past, future or backlog. */
function bucketsOf(snapshot: SnapshotOutput): (row: RowOutput) => string {
  const buckets = new Map(
    snapshot.iterations.map((iteration) => [iteration.path, iteration.bucket ?? "backlog"]),
  );
  return (row) => buckets.get(row.iteration) ?? "backlog";
}

/** My open work in Today's sections, in the plan's order; a section shows only when it holds something. */
function sectionsOf(snapshot: SnapshotOutput): readonly Section[] {
  const bucket = bucketsOf(snapshot);
  const open = myOpenRows(snapshot);
  const rest = open.filter((row) => !row.blocked);
  const waiting = rest.filter((row) => !isStarted(row) && !isContainer(row));
  const inBucket = (name: string): readonly RowOutput[] =>
    byRecency(waiting.filter((row) => bucket(row) === name));
  const sections: readonly Section[] = [
    {
      key: "blocked",
      query: `${mine} is:blocked`,
      rows: byRecency(open.filter((row) => row.blocked)),
      title: "Blocked",
    },
    {
      key: "progress",
      query: `${mine} is:started -is:blocked`,
      rows: rest
        .filter((row) => isStarted(row))
        .toSorted((left, right) => (right.age ?? 0) - (left.age ?? 0)),
      title: "In progress",
    },
    {
      key: "sprint",
      query: `${mine} iteration:@current ${notStarted}`,
      rows: inBucket("current"),
      title: "This sprint, not started",
    },
    {
      key: "active",
      note: "left over from past sprints",
      query: `${mine} iteration:@past ${notStarted}`,
      rows: inBucket("past"),
      title: "Other active",
    },
    {
      key: "unplanned",
      note: "where forgotten work hides",
      query: `${mine} iteration:@backlog ${notStarted}`,
      rows: inBucket("backlog"),
      title: "No sprint",
    },
    {
      collapsed: true,
      key: "later",
      note: "planned for later sprints",
      query: `${mine} iteration:@future ${notStarted}`,
      rows: inBucket("future"),
      title: "Backlog",
    },
    {
      collapsed: true,
      key: "containers",
      note: "they hold work; their children are the work",
      query: `${mine} type:Epic,Feature,Initiative -is:blocked`,
      rows: byRecency(rest.filter((row) => isContainer(row))),
      title: "Epics and features",
    },
  ];
  return sections.filter((section) => section.rows.length > 0);
}

/** The work I have in progress, blocked or not, as a soft limit counts it: started work, never a container. */
function inProgress(snapshot: SnapshotOutput): {
  readonly count: number;
  readonly query: string;
} {
  return {
    count: myOpenRows(snapshot).filter((row) => isStarted(row)).length,
    query: `${mine} is:started`,
  };
}

function blockedCount(snapshot: SnapshotOutput): {
  readonly count: number;
  readonly query: string;
} {
  return {
    count: myOpenRows(snapshot).filter((row) => row.blocked).length,
    query: `${mine} is:blocked`,
  };
}

/** My work in the current sprint by workflow stage, containers left out. */
function sprintStages(
  snapshot: SnapshotOutput,
): Readonly<Record<"todo" | "doing" | "review" | "done", number>> {
  const bucket = bucketsOf(snapshot);
  const counts = { doing: 0, done: 0, review: 0, todo: 0 };
  for (const row of snapshot.rows) {
    const column = columnOf(row);
    if (
      row.assignee === snapshot.me &&
      snapshot.me !== null &&
      !isContainer(row) &&
      bucket(row) === "current" &&
      column !== undefined
    ) {
      counts[column] += 1;
    }
  }
  return counts;
}

/** What I finished since `monday`: my rows finished or removed whose last change is on or after it, and the query
 * that lists them (`changed:` is the nearest the grammar has to a finished date). */
function finishedSince(
  snapshot: SnapshotOutput,
  monday: string,
): { readonly count: number; readonly query: string } {
  const since = Temporal.PlainDate.from(monday).toZonedDateTime({ timeZone: "UTC" }).toInstant();
  const count = snapshot.rows.filter(
    (row) =>
      snapshot.me !== null &&
      row.assignee === snapshot.me &&
      !isOpen(row) &&
      Temporal.Instant.compare(Temporal.Instant.from(row.changedAt), since) >= 0,
  ).length;
  return { count, query: `assignee:@me is:finished changed:>=${monday}` };
}

export {
  blockedCount,
  finishedSince,
  inProgress,
  isContainer,
  sectionsOf,
  sprintStages,
  type Section,
  type SectionKey,
};
