/* A person's feed: changes by day, newest first, and a state move read as its two states. */

import { expect, test } from "vite-plus/test";

import type { ItemChangeOutput } from "#api/client.ts";
import { byDay, moveOf } from "#board/person-feed.ts";
import { stageOrder } from "#board/person-stages.ts";
import { rowOf } from "#board/row-sample.ts";
import { snapshotOf } from "#board/team-sample.ts";

function change(at: string, kind: ItemChangeOutput["kind"], text: string): ItemChangeOutput {
  return { at, by: "Avery Chen", item: 1, kind, text };
}

test("groups changes by day, the newest day and change first", () => {
  const days = byDay(
    [
      change("2026-11-26T09:00:00Z", "state", "To Do → Doing"),
      change("2026-11-27T10:00:00Z", "comments", "2"),
      change("2026-11-26T15:00:00Z", "prOpened", "1 Thing"),
    ],
    "UTC",
  );
  expect(days.map((day) => [day.day, day.changes.map((entry) => entry.kind)])).toEqual([
    ["2026-11-27", ["comments"]],
    ["2026-11-26", ["prOpened", "state"]],
  ]);
});

test("reads a state move as its two states with their categories", () => {
  const snapshot = snapshotOf({
    states: [
      {
        states: [
          { category: "InProgress", name: "Doing" },
          { category: "Completed", name: "Done" },
        ],
        type: "Task",
      },
    ],
  });
  const row = rowOf({ id: 1 });
  expect(moveOf(snapshot, change("2026-11-26T09:00:00Z", "state", "Doing → Done"), row)).toEqual({
    from: { category: "InProgress", state: "Doing" },
    to: { category: "Completed", state: "Done" },
  });
  expect(moveOf(snapshot, change("2026-11-26T09:00:00Z", "state", "Gone"), row)).toBeUndefined();
  expect(moveOf(snapshot, change("2026-11-26T09:00:00Z", "comments", "2"), row)).toBeUndefined();
});

test("walks a person's work by stage", () => {
  expect(
    stageOrder([
      rowOf({ category: "Completed", id: 1 }),
      rowOf({ age: 1, category: "InProgress", id: 2 }),
      rowOf({ id: 3 }),
    ]),
  ).toEqual([3, 2, 1]);
});
