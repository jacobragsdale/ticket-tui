import { describe, expect, test } from "vite-plus/test";

import { bothOf, narrowed } from "#board/narrowing.ts";

const mark = { fields: ["assignee"], ids: [3, 5], tokens: 'assignee:"Avery Chen"' };

describe("narrowed", () => {
  test("adds a mark's tokens where the query holds none of its fields", () => {
    expect(narrowed("is:open", [{ label: "is:open", without: "" }], mark)).toBe(
      'is:open assignee:"Avery Chen"',
    );
  });

  test("opens the mark's rows by id where its tokens would widen the query", () => {
    const chips = [
      { label: "assignee:Avery Chen", without: "assignee:Blake" },
      { label: "assignee:Blake", without: "assignee:Avery Chen" },
    ];
    expect(narrowed("assignee:Avery Chen assignee:Blake", chips, mark)).toBe(
      "assignee:Avery Chen assignee:Blake id:3,5",
    );
  });

  test("reads a field's other name, and leaves an exclusion alone", () => {
    const sprint = { fields: ["iteration"], ids: [1], tokens: "iteration:X" };
    expect(narrowed("sprint:Y", [{ label: "sprint:Y", without: "" }], sprint)).toBe(
      "sprint:Y id:1",
    );
    expect(narrowed("-sprint:Y", [{ label: "-iteration:Y", without: "" }], sprint)).toBe(
      "-sprint:Y iteration:X",
    );
  });

  test("a cell is its row's and its column's rows together", () => {
    const column = { fields: ["priority"], ids: [5, 8], tokens: "priority:1" };
    expect(bothOf(mark, column)).toEqual({
      fields: ["assignee", "priority"],
      ids: [5],
      tokens: 'assignee:"Avery Chen" priority:1',
    });
  });
});
