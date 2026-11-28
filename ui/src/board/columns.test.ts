/* The columns' address form: a list read in the table's order with the title always shown, and a list saved before the
 * table had columns read as it was meant. */

import { describe, expect, test } from "vite-plus/test";

import { columnGrouping, columnsOf, columnsText, ownColumns } from "#board/columns.ts";

describe("a list of columns", () => {
  test("is read in the table's order, the title always among them", () => {
    expect(columnsOf("age,state,id")).toEqual(["id", "title", "state", "age"]);
  });

  test("written and read back is the same list", () => {
    const columns = columnsOf("id,type,assignee,remaining,changed") ?? [];
    expect(columnsOf(columnsText(columns))).toEqual(columns);
  });

  test("with every column hidden keeps the title", () => {
    expect(columnsOf(columnsText([]))).toEqual(["title"]);
  });

  test("from before the table keeps its id and reads signals as age, quiet and carried", () => {
    expect(columnsOf("state,priority,code,signals,assignee,sprint")).toEqual([
      "id",
      "title",
      "state",
      "priority",
      "assignee",
      "sprint",
      "code",
      "age",
      "quiet",
      "carried",
    ]);
  });

  test("drops a name it does not know", () => {
    expect(columnsOf("id,colour")).toEqual(["id", "title"]);
  });

  test("is no list at all when the address has none", () => {
    expect(columnsOf()).toBeUndefined();
  });
});

test("one person's list leaves out the assignee", () => {
  expect(ownColumns).not.toContain("assignee");
  expect(ownColumns).toContain("title");
});

test("a column groups by the field it shows, and only the fields a list groups by", () => {
  expect(columnGrouping("sprint")).toBe("iteration");
  expect(columnGrouping("assignee")).toBe("assignee");
  expect(columnGrouping("age")).toBeUndefined();
});
