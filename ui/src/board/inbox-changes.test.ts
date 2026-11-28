/* How the Inbox reads its rows: each row's changes as pieces, who made them, the days they fall on, the filters and
 * their counts, and a state's category for its dot. */

import { describe, expect, test } from "vite-plus/test";

import type { InboxRowOutput, ItemChangeOutput } from "#api/client.ts";
import { stateCategory } from "#board/rows.ts";
import { byDay, changedBy, kindCounts, piecesOf, rowMatches } from "#board/inbox-changes.ts";

function change(over: Partial<ItemChangeOutput>): ItemChangeOutput {
  return {
    at: "2026-11-27T10:00:00Z",
    by: "Blake Okoro",
    item: 1,
    kind: "state",
    text: "",
    ...over,
  };
}

function row(over: Partial<InboxRowOutput>): InboxRowOutput {
  return { changes: [], item: 1, latest: "2026-11-27T10:00:00Z", title: "", unread: true, ...over };
}

describe("a row's pieces", () => {
  test("fold state moves into one path and leave out the pull request's title", () => {
    expect(
      piecesOf([
        change({ kind: "prOpened", text: "73235 Add position loader" }),
        change({ text: "To Do → Doing" }),
        change({ text: "Doing → Done" }),
        change({ by: null, kind: "prClosed", text: "merged: 73235 Add position loader" }),
      ]),
    ).toEqual([
      { kind: "state", path: ["To Do", "Doing", "Done"] },
      { kind: "pr", title: "73235 Add position loader", what: "merged" },
    ]);
  });

  test("add comments up and keep the latest assignment", () => {
    expect(
      piecesOf([
        change({ kind: "comments", text: "2" }),
        change({ kind: "assigned", text: "Jordan Lee" }),
        change({ kind: "comments", text: "1" }),
        change({ kind: "assigned", text: "nobody" }),
      ]),
    ).toEqual([
      { count: 3, kind: "comments" },
      { kind: "assigned", to: null },
    ]);
  });

  test("name an abandoned pull request", () => {
    expect(piecesOf([change({ kind: "prClosed", text: "abandoned: Old idea" })])).toEqual([
      { kind: "pr", title: "Old idea", what: "abandoned" },
    ]);
  });
});

test("who changed a row is each person once, the latest first, nobody left out", () => {
  expect(
    changedBy([
      change({ by: "Avery Chen" }),
      change({ by: "Blake Okoro" }),
      change({ by: null }),
      change({ by: "Avery Chen" }),
    ]),
  ).toEqual(["Avery Chen", "Blake Okoro"]);
});

test("rows fall on the days of their latest change, newest first, named Today and Yesterday", () => {
  const days = byDay(
    [
      row({ item: 1, latest: "2026-11-27T13:00:00Z" }),
      row({ item: 2, latest: "2026-11-26T15:00:00Z" }),
      row({ item: 3, latest: "2026-11-24T09:00:00Z" }),
      row({ item: 4, latest: "2026-11-27T08:00:00Z" }),
    ],
    "2026-11-27T16:00:00Z",
    "UTC",
  );
  expect(days.map((day) => [day.label, day.rows.map((each) => each.item)])).toEqual([
    ["Today", [1, 4]],
    ["Yesterday", [2]],
    ["Tue 24 Nov", [3]],
  ]);
});

describe("the filters", () => {
  const rows = [
    row({ changes: [change({ kind: "prOpened" })], item: 1 }),
    row({ changes: [change({}), change({ kind: "comments", text: "1" })], item: 2, unread: false }),
  ];

  test("keep unread rows, and rows with a change of the kind asked", () => {
    expect(rows.filter((each) => rowMatches(each, { kind: undefined, unread: true }))).toHaveLength(
      1,
    );
    expect(rows.filter((each) => rowMatches(each, { kind: "pr", unread: false }))).toHaveLength(1);
    expect(rows.filter((each) => rowMatches(each, { kind: "sprint", unread: false }))).toHaveLength(
      0,
    );
  });

  test("count each kind's rows under the unread filter", () => {
    expect(kindCounts(rows, false)).toEqual({
      assigned: 0,
      comments: 1,
      pr: 1,
      sprint: 0,
      state: 1,
    });
    expect(kindCounts(rows, true)).toEqual({
      assigned: 0,
      comments: 0,
      pr: 1,
      sprint: 0,
      state: 0,
    });
  });
});

test("a state's category comes from the item's type, else any type with that state", () => {
  const states = [
    {
      states: [
        { category: "Proposed" as const, name: "New" },
        { category: "InProgress" as const, name: "Active" },
      ],
      type: "Bug",
    },
    { states: [{ category: "Completed" as const, name: "Done" }], type: "Task" },
  ];
  expect(stateCategory(states, "Bug", "Active")).toBe("InProgress");
  expect(stateCategory(states, "Bug", "Done")).toBe("Completed");
  expect(stateCategory(states, undefined, "Gone")).toBe("Unknown");
});
