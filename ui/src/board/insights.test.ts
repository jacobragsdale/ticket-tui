/* What Insights draws: the ids behind a mark, the age buckets of work in progress, last week against the weeks before,
 * and the breakdowns of open work with their queries. */

import { expect, test } from "vite-plus/test";

import type { WeekOutput } from "#api/client.ts";
import {
  ageIds,
  cycleIds,
  idsSearch,
  lastWeek,
  sharesBy,
  sharesBySprint,
} from "#board/insights.ts";
import { ageBuckets } from "#board/items-summary.ts";
import { rowOf } from "#board/row-sample.ts";
import { snapshotOf, sprint } from "#board/team-sample.ts";

test("lists a set of ids on Items, finished ones too, once each and in order", () => {
  expect(idsSearch([3, 1, 3])).toEqual({ finished: true, query: "id:1,3" });
  expect(idsSearch([])).toBeUndefined();
});

test("gathers cycle-time buckets, the last open-ended", () => {
  const cycle = [
    { count: 1, days: 0, ids: [1] },
    { count: 2, days: 1, ids: [2, 3] },
    { count: 1, days: 30, ids: [4] },
  ];
  expect(cycleIds(cycle, 0, 1)).toEqual([1, 2, 3]);
  expect(cycleIds(cycle, 1)).toEqual([2, 3, 4]);
});

const rows = [
  rowOf({ age: 0, category: "InProgress", id: 1 }),
  rowOf({ age: 4, category: "InProgress", id: 2 }),
  rowOf({ age: 45, category: "InProgress", id: 3 }),
  rowOf({ category: "InProgress", id: 4, type: "Epic" }),
  rowOf({ category: "Completed", id: 5 }),
];

test("counts work in progress by age, 30 and older in the last bucket, containers left out", () => {
  const buckets = ageBuckets(rows);
  expect(buckets).toHaveLength(31);
  expect(buckets[0]?.count).toBe(1);
  expect(buckets[4]?.count).toBe(1);
  expect(buckets[30]?.count).toBe(1);
  expect(ageIds(rows, 1)).toEqual([2, 3]);
  expect(ageIds(rows, 0, 3)).toEqual([1]);
});

function week(start: string, finished: number): WeekOutput {
  return {
    created: 0,
    createdIds: [],
    finished,
    finishedIds: [],
    start,
    started: 0,
    startedIds: [],
  };
}

test("last week is the last complete one, against the average of those before it", () => {
  const weeks = [
    week("2026-11-02", 2),
    week("2026-11-09", 4),
    week("2026-11-16", 9),
    week("2026-11-23", 1),
  ];
  const { week: last, average } = lastWeek(weeks);
  expect(last?.finished).toBe(9);
  expect(average).toBe(3);
});

test("breaks open work down by area, largest first, each with its query", () => {
  const shares = sharesBy(
    [
      rowOf({ area: String.raw`Ledger\Pricing`, id: 1 }),
      rowOf({ area: String.raw`Ledger\Pricing`, id: 2 }),
      rowOf({ area: String.raw`Ledger\Payments`, id: 3 }),
      rowOf({ area: String.raw`Ledger\Payments`, category: "Completed", id: 4 }),
    ],
    "area",
  );
  expect(shares.map((share) => [share.label, share.count])).toEqual([
    ["Pricing", 2],
    ["Payments", 1],
  ]);
  expect(shares[0]?.query).toBe(String.raw`area:Ledger\Pricing is:open`);
});

test("breaks open work down by where it is planned", () => {
  const snapshot = snapshotOf({
    rows: [
      rowOf({ id: 1, iteration: sprint("Sprint 24") }),
      rowOf({ id: 2, iteration: sprint("Sprint 25") }),
      rowOf({ id: 3, iteration: sprint("Sprint 26") }),
      rowOf({ id: 4, iteration: "Ledger" }),
    ],
  });
  expect(sharesBySprint(snapshot).map((share) => [share.key, share.count])).toEqual([
    ["current", 1],
    ["next", 1],
    ["later", 1],
    ["backlog", 1],
  ]);
});
