/* Filtering Items without knowing the grammar: the values each field offers with their counts and the special values
 * first, a value chosen and chosen again, and completion of the token under the caret in the query box. */

import { describe, expect, test } from "vite-plus/test";

import type { FacetOutput } from "#api/client.ts";
import { complete, completions, tokenAt } from "#board/items-complete.ts";
import { optionsFor, toggled, withToken } from "#board/items-filter.ts";
import type { FilterInputs } from "#board/items-filter.ts";
import { rowOf } from "#board/row-sample.ts";

const facets: readonly FacetOutput[] = [
  {
    field: "state",
    label: "State",
    values: [
      { count: 10, selected: false, value: "To Do" },
      { count: 8, selected: false, value: "Doing" },
      { count: 6, selected: false, value: "Done" },
    ],
  },
  {
    field: "assignee",
    label: "Assignee",
    values: [
      { count: 83, selected: false, value: "Unassigned" },
      { count: 28, selected: true, value: "Avery Chen" },
      { count: 18, selected: false, value: "Jordan Lee" },
    ],
  },
  {
    field: "iteration",
    label: "Iteration",
    values: [
      { count: 7, selected: false, value: String.raw`Ledger\Sprint 24` },
      { count: 3, selected: false, value: String.raw`Ledger\Sprint 23` },
    ],
  },
];

const inputs: FilterInputs = {
  chips: [{ label: "assignee:Avery Chen", without: "words" }],
  context: {
    iterations: [
      {
        bucket: "current",
        finish: null,
        name: "Sprint 24",
        path: String.raw`Ledger\Sprint 24`,
        start: null,
      },
    ],
    me: "Jordan Lee",
    openStates: new Set(["to do", "doing"]),
  },
  facets,
  rows: [rowOf({ blocked: true, code: "open", id: 1 }), rowOf({ id: 2 })],
};

describe("a field's values", () => {
  test("open with the special values, counted from the facets", () => {
    const people = optionsFor("assignee", inputs);
    expect(people.map((entry) => [entry.token, entry.count])).toEqual([
      ["assignee:@me", 18],
      ["assignee:@none", 83],
      ['assignee:"Avery Chen"', 28],
      ['assignee:"Jordan Lee"', 18],
    ]);
    expect(optionsFor("state", inputs)[0]).toMatchObject({ count: 18, token: "state:@open" });
    expect(optionsFor("sprint", inputs)[0]).toMatchObject({
      count: 7,
      token: "iteration:@current",
    });
  });

  test("shorten a path to its last segment and keep it whole as a hint", () => {
    const sprint = optionsFor("iteration", inputs).find((entry) => entry.label === "Sprint 23");
    expect(sprint).toMatchObject({
      hint: String.raw`Ledger\Sprint 23`,
      token: String.raw`iteration:"Ledger\\Sprint 23"`,
    });
  });

  test("mark what the query asks for, by the server's chip or facet", () => {
    const avery = optionsFor("assignee", inputs).find((entry) => entry.label === "Avery Chen");
    expect(avery?.selected).toBe(true);
  });

  test("count the code chips and the flags over the rows shown", () => {
    expect(optionsFor("code", inputs).find((entry) => entry.token === "code:open")?.count).toBe(1);
    expect(optionsFor("is", inputs).find((entry) => entry.token === "is:blocked")?.count).toBe(1);
  });

  test("add a token when chosen, and leave what the server's chip leaves when chosen again", () => {
    const people = optionsFor("assignee", inputs);
    const jordan = people.find((entry) => entry.label === "Jordan Lee");
    const avery = people.find((entry) => entry.label === "Avery Chen");
    expect(jordan === undefined ? "" : toggled("words", jordan, inputs.chips)).toBe(
      'words assignee:"Jordan Lee"',
    );
    expect(
      avery === undefined ? "" : toggled('words assignee:"Avery Chen"', avery, inputs.chips),
    ).toBe("words");
    expect(withToken("  ", "is:stuck")).toBe("is:stuck");
  });
});

describe("the token under the caret", () => {
  test("splits at spaces outside quotes", () => {
    expect(tokenAt('state:doing assignee:"Avery Ch', 30)).toEqual({
      end: 30,
      start: 12,
      text: 'assignee:"Avery Ch',
    });
    expect(tokenAt("state:doing words", 3)).toEqual({ end: 11, start: 0, text: "sta" });
  });

  test("completes to a field's name, then to its values with their counts", () => {
    expect(completions("sta", inputs).map((entry) => entry.insert)).toEqual(["state:"]);
    expect(completions("-assig", inputs).map((entry) => entry.insert)).toEqual(["-assignee:"]);
    const states = completions("state:do", inputs);
    expect(states.map((entry) => [entry.insert, entry.count])).toEqual([
      ['state:"To Do"', 10],
      ["state:Doing", 8],
      ["state:Done", 6],
    ]);
    expect(completions("is:bl", inputs).map((entry) => entry.insert)).toEqual(["is:blocked"]);
  });

  test("offers nothing for plain words, an unknown field or a value already whole", () => {
    expect(completions("", inputs)).toEqual([]);
    expect(completions("words1", inputs)).toEqual([]);
    expect(completions("colour:red", inputs)).toEqual([]);
    expect(completions("state:Doing", inputs)).toEqual([]);
  });

  test("replaces the token, a space after a value and the caret after it", () => {
    const text = "sta words";
    const [field] = completions("sta", inputs);
    const token = tokenAt(text, 3);
    expect(field === undefined ? undefined : complete(text, token, field)).toEqual({
      caret: 6,
      text: "state: words",
    });
    const [value] = completions("state:to", inputs);
    expect(
      value === undefined ? undefined : complete("state:to", tokenAt("state:to", 8), value),
    ).toEqual({ caret: 14, text: 'state:"To Do" ' });
  });
});
