/* Items' layouts by field: the matrix's counts and totals, the keys' order and words, the query that selects a key,
 * and the summary strip's tallies, all pure. */

import { describe, expect, test } from "vite-plus/test";

import { cellOf, cellRows, keyLabel, keyQuery, keysOf, pivot } from "#board/items-pivot.ts";
import { ageBuckets, ageQuery, tally, topOf } from "#board/items-summary.ts";
import { rowOf } from "#board/row-sample.ts";

const rows = [
  rowOf({ assignee: "Avery Chen", category: "InProgress", id: 1, remaining: 4, state: "Doing" }),
  rowOf({ assignee: "Avery Chen", category: "Proposed", id: 2, remaining: 2, state: "To Do" }),
  rowOf({ assignee: null, category: "Proposed", id: 3, state: "To Do" }),
  rowOf({ assignee: "Blake Okoro", category: "InProgress", code: "open", id: 4, state: "Doing" }),
  rowOf({ assignee: "Blake Okoro", category: "Completed", id: 5, priority: 1, state: "Done" }),
];

describe("a matrix", () => {
  test("counts each cell and totals each row, each column and the whole", () => {
    const table = pivot(rows, "assignee", "stage");
    expect(table.rowKeys).toEqual(["Avery Chen", "Blake Okoro", ""]);
    expect(table.columnKeys).toEqual(["todo", "doing", "review", "done"]);
    expect(cellOf(table, "Avery Chen", "doing")).toEqual({ count: 1, hours: 4 });
    expect(cellOf(table, "Blake Okoro", "review")).toEqual({ count: 1, hours: 0 });
    expect(cellOf(table, "", "doing")).toEqual({ count: 0, hours: 0 });
    expect(table.rowTotals.get("Avery Chen")).toEqual({ count: 2, hours: 6 });
    expect(table.columnTotals.get("todo")).toEqual({ count: 2, hours: 2 });
    expect(table.total).toEqual({ count: 5, hours: 6 });
  });

  test("lists exactly the rows of one cell", () => {
    const shown = cellRows(rows, { across: "stage", column: "todo", down: "assignee", row: "" });
    expect(shown.map((row) => row.id)).toEqual([3]);
  });

  test("puts states in workflow order and the empty key last", () => {
    expect(keysOf(rows, "state")).toEqual(["To Do", "Doing", "Done"]);
    expect(keysOf(rows, "priority")).toEqual(["1", ""]);
  });
});

describe("a key", () => {
  test("reads as words", () => {
    expect(keyLabel("assignee", "")).toBe("Unassigned");
    expect(keyLabel("priority", "2")).toBe("P2");
    expect(keyLabel("priority", "")).toBe("No priority");
    expect(keyLabel("stage", "review")).toBe("In review");
    expect(keyLabel("sprint", String.raw`Ledger\Sprint 24`)).toBe("Sprint 24");
  });

  test("selects its rows in the grammar the server reads", () => {
    expect(keyQuery("assignee", "Avery Chen", rows)).toBe('assignee:"Avery Chen"');
    expect(keyQuery("assignee", "", rows)).toBe("assignee:@none");
    expect(keyQuery("priority", "", rows)).toBe("priority:—");
    expect(keyQuery("sprint", String.raw`Ledger\Sprint 24`, rows)).toBe(
      String.raw`iteration:"Ledger\\Sprint 24"`,
    );
    expect(keyQuery("stage", "todo", rows)).toBe('state:"To Do"');
    expect(keyQuery("stage", "review", rows)).toBe(
      "state:Doing code:open code:draft code:failing code:approved",
    );
    expect(keyQuery("stage", "doing", rows)).toBe(
      "state:Doing -code:open -code:draft -code:failing -code:approved",
    );
  });
});

describe("the summary strip", () => {
  test("tallies a field in its order, and keeps the largest few with the rest as others", () => {
    const people = tally(rows, "assignee");
    expect(people.map((entry) => [entry.key, entry.count])).toEqual([
      ["Avery Chen", 2],
      ["Blake Okoro", 2],
      ["", 1],
    ]);
    const top = topOf(people, 1);
    expect(top.shown.map((entry) => entry.key)).toEqual(["Avery Chen"]);
    expect(top.others).toEqual({ count: 3, hours: 0, key: "others" });
    expect(topOf(people, 5).others).toBeUndefined();
  });

  test("buckets the age of work in progress by day, the last gathering the oldest", () => {
    const aged = [rowOf({ age: 2, id: 1 }), rowOf({ age: 45, id: 2 }), rowOf({ age: null, id: 3 })];
    const buckets = ageBuckets(aged);
    expect(buckets).toHaveLength(31);
    expect(buckets[2]?.count).toBe(1);
    expect(buckets[30]?.count).toBe(1);
  });

  test("writes an age range as a bound and an exclusion, since one field's values are or'd", () => {
    expect(ageQuery(4, 7)).toBe("age:>=4 -age:>7");
    expect(ageQuery(30)).toBe("age:>=30");
  });
});
