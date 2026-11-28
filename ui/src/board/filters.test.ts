/* The query a link to Items writes: a value bare when the server reads it back whole, quoted as the server's own
 * `quote_if_needed` writes it when not. */

import { describe, expect, test } from "vite-plus/test";

import { filterQuery, itemsSearch, quoteValue } from "#board/filters.ts";

describe("a value in a query", () => {
  test("is bare when nothing in it would split it", () => {
    expect(quoteValue("urgent")).toBe("urgent");
    expect(quoteValue(String.raw`Ledger\Payments`)).toBe(String.raw`Ledger\Payments`);
  });

  test("is quoted when it holds a space, a colon or a comma", () => {
    expect(quoteValue("Avery Chen")).toBe('"Avery Chen"');
    expect(quoteValue("team:core")).toBe('"team:core"');
    expect(quoteValue("doing,review")).toBe('"doing,review"');
  });

  test("escapes a backslash and a double quote inside quotes, the backslash first", () => {
    expect(quoteValue(String.raw`Ledger\Sprint 1`)).toBe(String.raw`"Ledger\\Sprint 1"`);
    expect(quoteValue('say "when"')).toBe(String.raw`"say \"when\""`);
  });

  test("is quoted when it opens with a quote, which would read as a quoted value", () => {
    expect(quoteValue("'draft")).toBe(`"'draft"`);
  });
});

describe("the query that selects a value", () => {
  test("names the field and the value", () => {
    expect(filterQuery("assignee", "Avery Chen")).toBe('assignee:"Avery Chen"');
    expect(filterQuery("tag", "urgent")).toBe("tag:urgent");
    expect(filterQuery("priority", 1)).toBe("priority:1");
    expect(filterQuery("parent", 73_001)).toBe("parent:73001");
    expect(filterQuery("area", String.raw`Ledger\Payments`)).toBe(String.raw`area:Ledger\Payments`);
    expect(filterQuery("iteration", String.raw`Ledger\Sprint 24`)).toBe(
      String.raw`iteration:"Ledger\\Sprint 24"`,
    );
  });

  test("is unassigned work for no person, and the server's dash for no priority", () => {
    expect(filterQuery("assignee", null)).toBe("assignee:@none");
    expect(filterQuery("priority", null)).toBe("priority:—");
  });
});

test("Items' search for a query shows finished work only when asked", () => {
  expect(itemsSearch("tag:urgent")).toEqual({ query: "tag:urgent" });
  expect(itemsSearch("state:Done", true)).toEqual({ finished: true, query: "state:Done" });
});
