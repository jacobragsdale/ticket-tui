/* The sort model: its address form, the cycle a header click walks, and the order it puts rows in, rows with no value
 * last whichever the direction. The orders the page has always had read as they did. */

import { describe, expect, test } from "vite-plus/test";

import { nextSort, sortOf, sortRows, sortText, sortTextOf } from "#board/display.ts";
import { rowOf } from "#board/row-sample.ts";

describe("a sort's address form", () => {
  test("a field alone sorts in its own direction, which for the old orders is the one each had", () => {
    expect(sortOf("changed")).toEqual({ dir: "desc", field: "changed" });
    expect(sortOf("created")).toEqual({ dir: "desc", field: "created" });
    expect(sortOf("age")).toEqual({ dir: "desc", field: "age" });
    expect(sortOf("quiet")).toEqual({ dir: "desc", field: "quiet" });
    expect(sortOf("priority")).toEqual({ dir: "asc", field: "priority" });
    expect(sortOf("id")).toEqual({ dir: "asc", field: "id" });
    expect(sortOf("title")).toEqual({ dir: "asc", field: "title" });
  });

  test("a direction after a colon is taken as written", () => {
    expect(sortOf("age:asc")).toEqual({ dir: "asc", field: "age" });
    expect(sortOf("priority:desc")).toEqual({ dir: "desc", field: "priority" });
    expect(sortOf("assignee:asc")).toEqual({ dir: "asc", field: "assignee" });
  });

  test("anything else reads as no sort", () => {
    expect(sortOf()).toBeUndefined();
    expect(sortOf("")).toBeUndefined();
    expect(sortOf("colour")).toBeUndefined();
    expect(sortOf("age:up")).toBeUndefined();
    expect(sortOf("age:asc:desc")).toBeUndefined();
    expect(sortOf(3)).toBeUndefined();
  });

  test("a sort is written short when it is the field's own direction, and reads back the same", () => {
    expect(sortText({ dir: "desc", field: "age" })).toBe("age");
    expect(sortText({ dir: "asc", field: "age" })).toBe("age:asc");
    expect(sortText({ dir: "desc", field: "priority" })).toBe("priority:desc");
    for (const text of [
      "age",
      "age:asc",
      "priority",
      "priority:desc",
      "remaining",
      "sprint:desc",
    ]) {
      expect(sortTextOf(text)).toBe(text);
    }
    expect(sortTextOf("age:desc")).toBe("age");
  });
});

describe("a header click", () => {
  test("sorts ascending, then descending, then not at all", () => {
    const first = nextSort(undefined, "age");
    expect(first).toEqual({ dir: "asc", field: "age" });
    const second = nextSort(first, "age");
    expect(second).toEqual({ dir: "desc", field: "age" });
    expect(nextSort(second, "age")).toBeUndefined();
  });

  test("on another column starts that column ascending", () => {
    expect(nextSort({ dir: "desc", field: "age" }, "title")).toEqual({
      dir: "asc",
      field: "title",
    });
  });
});

function ids(rows: readonly { readonly id: number }[]): readonly number[] {
  return rows.map((row) => row.id);
}

describe("sorting rows", () => {
  test("puts a row with no value last in both directions", () => {
    const rows = [rowOf({ id: 1 }), rowOf({ age: 3, id: 2 }), rowOf({ age: 9, id: 3 })];
    expect(ids(sortRows(rows, { dir: "asc", field: "age" }))).toEqual([2, 3, 1]);
    expect(ids(sortRows(rows, { dir: "desc", field: "age" }))).toEqual([3, 2, 1]);
  });

  test("sorts priorities by number, the unprioritised last, as the old order did", () => {
    const rows = [
      rowOf({ id: 1, priority: null }),
      rowOf({ id: 2, priority: 3 }),
      rowOf({ id: 3, priority: 1 }),
    ];
    const sort = sortOf("priority") ?? { dir: "asc", field: "id" };
    expect(ids(sortRows(rows, sort))).toEqual([3, 2, 1]);
  });

  test("sorts the newest change first under the old `changed` order", () => {
    const rows = [
      rowOf({ changedAt: "2026-11-01T00:00:00Z", id: 1 }),
      rowOf({ changedAt: "2026-11-20T00:00:00Z", id: 2 }),
      rowOf({ changedAt: "2026-11-10T00:00:00Z", id: 3 }),
    ];
    expect(ids(sortRows(rows, { dir: "desc", field: "changed" }))).toEqual([2, 3, 1]);
  });

  test("reads numbers inside names as numbers, so Sprint 9 comes before Sprint 10", () => {
    const rows = [
      rowOf({ id: 1, iteration: String.raw`Ledger\Sprint 10` }),
      rowOf({ id: 2, iteration: String.raw`Ledger\Sprint 9` }),
    ];
    expect(ids(sortRows(rows, { dir: "asc", field: "sprint" }))).toEqual([2, 1]);
  });

  test("sorts states by workflow, then by name", () => {
    const rows = [
      rowOf({ category: "Completed", id: 1, state: "Done" }),
      rowOf({ category: "Proposed", id: 2, state: "To Do" }),
      rowOf({ category: "InProgress", id: 3, state: "Doing" }),
    ];
    expect(ids(sortRows(rows, { dir: "asc", field: "state" }))).toEqual([2, 3, 1]);
  });

  test("keeps rows that tie in the order they came in", () => {
    const rows = [rowOf({ id: 3, priority: 2 }), rowOf({ id: 1, priority: 2 })];
    expect(ids(sortRows(rows, { dir: "desc", field: "priority" }))).toEqual([3, 1]);
  });

  test("sorts children by the share done, work with none last", () => {
    const rows = [
      rowOf({ id: 1 }),
      rowOf({ childrenDone: 1, childrenTotal: 4, id: 2 }),
      rowOf({ childrenDone: 3, childrenTotal: 4, id: 3 }),
    ];
    expect(ids(sortRows(rows, { dir: "desc", field: "children" }))).toEqual([3, 2, 1]);
  });
});
