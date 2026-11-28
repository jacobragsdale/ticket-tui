/* What the Sprint page works out from a sprint: scope split into parts that add up, a list narrowed to one person,
 * the burn-up's ideal and today, the dates and days in words, and the query that lists any of it on Items. */

import { describe, expect, test } from "vite-plus/test";

import type { SprintOutput } from "#api/client.ts";
import { rowOf } from "#board/row-sample.ts";
import {
  datesInWords,
  daysWords,
  doneShare,
  holdsFinished,
  idealLine,
  idsFor,
  idsOf,
  idsQuery,
  pickerSprints,
  todayMark,
} from "#board/sprint.ts";

const sprint: SprintOutput = {
  bucket: "current",
  burnup: [
    { date: "2026-11-23", done: 1, scope: 6 },
    { date: "2026-11-24", done: 2, scope: 7 },
  ],
  capacityKnown: true,
  daysLeft: 6,
  finish: "2026-12-04T00:00:00Z",
  leftovers: [20],
  name: "Sprint 24",
  next: String.raw`Ledger\Sprint 25`,
  noActivity: [1],
  path: String.raw`Ledger\Sprint 24`,
  people: [],
  previous: String.raw`Ledger\Sprint 23`,
  scope: {
    added: [6, 7],
    carried: [3, 4, 7],
    carriedTwice: [4, 7],
    planned: [1, 2, 3, 4, 5],
    removed: [9],
  },
  sprints: [
    { name: "Sprint 23", path: String.raw`Ledger\Sprint 23` },
    { name: "Sprint 24", path: String.raw`Ledger\Sprint 24` },
  ],
  start: "2026-11-23T00:00:00Z",
  states: { doing: [2, 3], done: [4, 5], review: [6], todo: [1, 7] },
  trailing: 0,
  workingDays: 10,
};

describe("a sprint's scope", () => {
  test("splits into parts that add up to the planned and the added", () => {
    const parts = (["plannedNew", "addedNew", "carriedOnce", "carriedTwice"] as const).map((list) =>
      idsOf(sprint, list),
    );
    expect(parts).toEqual([[1, 2, 5], [6], [3], [4, 7]]);
    expect(parts.flat().length).toBe(sprint.scope.planned.length + sprint.scope.added.length);
  });

  test("keeps the server's own lists as they are", () => {
    expect(idsOf(sprint, "carried")).toEqual([3, 4, 7]);
    expect(idsOf(sprint, "leftovers")).toEqual([20]);
  });
});

describe("a list narrowed to a person", () => {
  const byId = new Map([
    [2, rowOf({ assignee: "Avery Chen", id: 2 })],
    [3, rowOf({ assignee: null, id: 3 })],
  ]);

  test("keeps their rows, unassigned work as @none", () => {
    expect(idsFor(sprint, "doing", "Avery Chen", byId)).toEqual([2]);
    expect(idsFor(sprint, "doing", "@none", byId)).toEqual([3]);
  });

  test("is the whole list when nobody is named", () => {
    expect(idsFor(sprint, "doing", undefined, byId)).toEqual([2, 3]);
  });
});

test("the share done counts the four states", () => {
  expect(doneShare(sprint)).toBe(2 / 7);
});

test("a list holding finished work asks Items to show it", () => {
  expect(holdsFinished("done")).toBe(true);
  expect(holdsFinished("planned")).toBe(true);
  expect(holdsFinished("todo")).toBe(false);
  expect(holdsFinished("leftovers")).toBe(false);
});

test("a list's query names its ids, and an empty one has none", () => {
  expect(idsQuery([3, 4])).toBe("id:3,4");
  expect(idsQuery([])).toBeUndefined();
});

describe("the burn-up", () => {
  test("ideal runs from nothing at the start to today's scope at the finish", () => {
    expect(idealLine(sprint)).toEqual({
      from: { date: "2026-11-23", value: 0 },
      to: { date: "2026-12-04", value: 7 },
    });
  });

  test("has no ideal without dates", () => {
    expect(idealLine({ ...sprint, finish: null, start: null })).toBeUndefined();
  });

  test("marks today only while the sprint runs", () => {
    const today = Temporal.PlainDate.from("2026-11-27");
    expect(todayMark(sprint, today)).toBe("2026-11-27");
    expect(todayMark({ ...sprint, bucket: "past" }, today)).toBeUndefined();
  });
});

describe("a sprint in words", () => {
  test("gives its dates, or says it has none", () => {
    expect(datesInWords(sprint.start, sprint.finish)).toBe("23 Nov – 4 Dec");
    expect(datesInWords(null, null)).toBe("no dates");
  });

  test("gives the days left while it runs, and when it finished or starts otherwise", () => {
    expect(daysWords(sprint)).toBe("6 working days left");
    expect(daysWords({ ...sprint, daysLeft: 1 })).toBe("Last working day");
    expect(daysWords({ ...sprint, bucket: "past" })).toBe("Finished 4 Dec");
    expect(daysWords({ ...sprint, bucket: "future" })).toBe("Starts 23 Nov, 10 working days");
    expect(daysWords({ ...sprint, start: null })).toBe("No dates set");
  });
});

test("the picker lists each sprint with its dates and marks the current one", () => {
  expect(
    pickerSprints(sprint, [
      {
        bucket: "current",
        finish: sprint.finish,
        name: "Sprint 24",
        path: sprint.path,
        start: sprint.start,
      },
    ]),
  ).toEqual([
    { current: false, dates: "no dates", name: "Sprint 23", path: String.raw`Ledger\Sprint 23` },
    {
      current: true,
      dates: "23 Nov – 4 Dec",
      name: "Sprint 24",
      path: String.raw`Ledger\Sprint 24`,
    },
  ]);
});
