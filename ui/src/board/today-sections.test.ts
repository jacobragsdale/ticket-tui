import { defaultZone } from "@basis/ui";
/* Today's sections and figures, counted from the board's rows: real work only in progress, each section's rows in its
 * order and its query for Items, and the tiles' counts. */

import { describe, expect, test } from "vite-plus/test";

import type { RowOutput, SnapshotOutput } from "#api/client.ts";
import { rowOf } from "#board/row-sample.ts";
import {
  blockedCount,
  finishedSince,
  inProgress,
  sectionsOf,
  sprintStages,
} from "#board/today-sections.ts";

const me = "Jordan Lee";

function snapshotOf(rows: readonly RowOutput[]): SnapshotOutput {
  return {
    ageHistory: { finished: 0, percentiles: null },
    areas: [],
    iterations: [
      { bucket: "backlog", finish: null, name: "Ledger", path: "Ledger", start: null },
      {
        bucket: "past",
        finish: "2026-11-20T00:00:00Z",
        name: "Sprint 23",
        path: String.raw`Ledger\Sprint 23`,
        start: "2026-11-09T00:00:00Z",
      },
      {
        bucket: "current",
        finish: "2026-12-04T00:00:00Z",
        name: "Sprint 24",
        path: String.raw`Ledger\Sprint 24`,
        start: "2026-11-23T00:00:00Z",
      },
      {
        bucket: "future",
        finish: "2026-12-18T00:00:00Z",
        name: "Sprint 25",
        path: String.raw`Ledger\Sprint 25`,
        start: "2026-12-07T00:00:00Z",
      },
    ],
    me,
    organization: "team",
    people: [me],
    project: "Ledger",
    roster: [me],
    rows: [...rows],
    seq: 1,
    settings: { blockedTag: "Blocked", landing: "today", staleDays: 14, wipLimit: 2 },
    states: [],
    sync: { lastSyncedAt: null, message: null, state: "idle" },
    tags: [],
  };
}

const current = String.raw`Ledger\Sprint 24`;
const rows = [
  rowOf({ age: 3, assignee: me, category: "InProgress", id: 1, iteration: current }),
  rowOf({ age: 9, assignee: me, category: "InProgress", id: 2, iteration: current }),
  rowOf({ age: 1, assignee: me, blocked: true, category: "InProgress", id: 3 }),
  rowOf({ assignee: me, category: "InProgress", id: 4, iteration: "Ledger", type: "Epic" }),
  rowOf({ assignee: me, category: "Proposed", id: 5, iteration: current }),
  rowOf({ assignee: me, category: "Proposed", id: 6, iteration: String.raw`Ledger\Sprint 23` }),
  rowOf({ assignee: me, category: "Proposed", id: 7, iteration: "Ledger" }),
  rowOf({ assignee: me, category: "Proposed", id: 8, iteration: String.raw`Ledger\Sprint 25` }),
  rowOf({ assignee: me, category: "Proposed", id: 9, iteration: current, type: "Feature" }),
  rowOf({
    assignee: me,
    category: "Completed",
    changedAt: "2026-11-24T10:00:00Z",
    id: 10,
    iteration: current,
  }),
  rowOf({
    assignee: me,
    category: "Completed",
    changedAt: "2026-11-20T10:00:00Z",
    id: 11,
    iteration: current,
  }),
  rowOf({ age: 2, assignee: "Avery Chen", category: "InProgress", id: 12, iteration: current }),
];
const snapshot = snapshotOf(rows);

describe("sectionsOf", () => {
  const sections = sectionsOf(snapshot);
  const byKey = new Map(sections.map((section) => [section.key, section]));

  test("lists my open work in the plan's order, each row once", () => {
    expect(sections.map((section) => section.key)).toEqual([
      "blocked",
      "progress",
      "sprint",
      "active",
      "unplanned",
      "later",
      "containers",
    ]);
    const ids = sections.flatMap((section) => section.rows.map((row) => row.id));
    expect(ids.toSorted((left, right) => left - right)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  test("puts real work in progress, the longest-running first, and containers apart", () => {
    expect(byKey.get("progress")?.rows.map((row) => row.id)).toEqual([2, 1]);
    expect(byKey.get("containers")?.rows.map((row) => row.id)).toEqual([4, 9]);
    expect(byKey.get("sprint")?.rows.map((row) => row.id)).toEqual([5]);
  });

  test("files work not started by its sprint", () => {
    expect(byKey.get("active")?.rows.map((row) => row.id)).toEqual([6]);
    expect(byKey.get("unplanned")?.rows.map((row) => row.id)).toEqual([7]);
    expect(byKey.get("later")?.rows.map((row) => row.id)).toEqual([8]);
  });

  test("folds the backlog and the containers, and gives each section its query", () => {
    expect(
      sections.filter((section) => section.collapsed === true).map((section) => section.key),
    ).toEqual(["later", "containers"]);
    expect(byKey.get("progress")?.query).toBe("assignee:@me state:@open is:started -is:blocked");
    expect(byKey.get("unplanned")?.query).toBe(
      "assignee:@me state:@open no:sprint -is:started -is:blocked -type:Epic,Feature,Initiative",
    );
  });

  test("leaves out an empty section", () => {
    const one = sectionsOf(snapshotOf([rows[0] ?? rowOf({ id: 0 })]));
    expect(one.map((section) => section.key)).toEqual(["progress"]);
  });
});

describe("the tiles", () => {
  test("count work in progress with blocked work, never a container", () => {
    expect(inProgress(snapshot)).toEqual({
      count: 3,
      query: "assignee:@me state:@open is:started",
    });
    expect(blockedCount(snapshot).count).toBe(1);
  });

  test("split my sprint by stage, containers and other people's work left out", () => {
    expect(sprintStages(snapshot)).toEqual({ doing: 3, done: 2, review: 0, todo: 1 });
  });

  test("count what I finished since Monday here, with the query that lists it", () => {
    const monday = Temporal.PlainDate.from("2026-11-23")
      .toZonedDateTime({ timeZone: defaultZone })
      .toInstant();
    expect(finishedSince(snapshot, "2026-11-23")).toEqual({
      count: 1,
      query: `assignee:@me is:finished changed:>=${monday.toString()}`,
    });
  });
});
