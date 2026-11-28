/* Items' address: each choice read back, a stale or partial link opened as the default, an old link's area read into
 * the query, and a saved view storing and restoring the layout, its columns and the summary strip. */

import { describe, expect, test } from "vite-plus/test";

import type { ViewOutput } from "#api/client.ts";
import { itemsView, validateItemsSearch } from "#board/search.ts";
import { differs, searchOf, webOf } from "#board/views.ts";

describe("the Items address", () => {
  test("reads the layout, the columns, the measure, the cell and the summary", () => {
    const view = itemsView(
      validateItemsSearch({
        cell: ["Avery Chen", "doing"],
        columns: "priority",
        group: "assignee",
        layout: "matrix",
        measure: "hours",
        summary: true,
      }),
    );
    expect(view).toMatchObject({
      across: "priority",
      cell: { column: "doing", row: "Avery Chen" },
      group: "assignee",
      layout: "matrix",
      measure: "hours",
      summary: true,
    });
  });

  test("opens a stale or partial link as the default", () => {
    const view = itemsView(
      validateItemsSearch({
        cell: ["one"],
        columns: "colour",
        group: "mood",
        layout: "gallery",
        measure: "weight",
        summary: "yes",
      }),
    );
    expect(view).toMatchObject({
      across: "stage",
      cell: undefined,
      group: "none",
      layout: "list",
      measure: "count",
      summary: false,
    });
  });

  test("groups by stage, parent and tag", () => {
    expect(itemsView(validateItemsSearch({ group: "tag" })).group).toBe("tag");
    expect(itemsView(validateItemsSearch({ group: "parent" })).group).toBe("parent");
  });

  test("reads an old link's area into the query", () => {
    const view = itemsView(
      validateItemsSearch({ area: String.raw`Ledger\Payments`, query: "state:doing" }),
    );
    expect(view.query).toBe(String.raw`state:doing area:Ledger\Payments`);
    expect(view.area).toBe("");
  });
});

describe("a saved view", () => {
  const view = itemsView(
    validateItemsSearch({
      columns: "priority",
      group: "assignee",
      layout: "matrix",
      summary: true,
    }),
  );
  const saved: ViewOutput = {
    count: 0,
    name: "Matrix",
    pinned: false,
    query: view.query,
    web: { ...webOf(view, false), columns: "priority", summary: true },
  };

  test("stores the matrix, its columns and the summary, and opens as it was saved", () => {
    expect(webOf(view, false)).toMatchObject({
      columns: "priority",
      layout: "matrix",
      summary: true,
    });
    expect(searchOf(saved)).toMatchObject({
      columns: "priority",
      group: "assignee",
      layout: "matrix",
      summary: true,
      view: "Matrix",
    });
    expect(differs(saved, view)).toBe(false);
  });

  test("shows the unsaved dot when the columns or the summary change", () => {
    expect(differs(saved, { ...view, across: "stage" })).toBe(true);
    expect(differs(saved, { ...view, summary: false })).toBe(true);
  });
});
