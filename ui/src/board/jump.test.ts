/* The jump dialog's search: literal matching of ids and title words, unfinished first, the sprints' order, and that a
 * keystroke over 5,000 rows stays well inside a frame. */

import { describe, expect, it } from "vite-plus/test";

import type { IterationOutput, RowOutput } from "#api/client.ts";
import { holds, matchItems, searchable, sprintsInOrder, wordsOf } from "#board/jump.ts";

function row(id: number, title: string, fields: Partial<RowOutput> = {}): RowOutput {
  return {
    age: null,
    ageBand: 0,
    area: "Ledger",
    assignee: null,
    blocked: false,
    carried: 0,
    category: "Proposed",
    changedAt: "2026-11-20T10:00:00Z",
    childrenDone: 0,
    childrenTotal: 0,
    code: "none",
    createdAt: "2026-11-01T10:00:00Z",
    detailsRev: 0,
    id,
    iteration: "Ledger",
    moved: null,
    parent: null,
    priority: null,
    pullRequests: [],
    quiet: null,
    remaining: null,
    rev: 1,
    state: "To Do",
    stuck: false,
    tags: [],
    title,
    type: "Task",
    untouched: false,
    url: "",
    ...fields,
  };
}

const rows = [
  row(73_001, "Settlement rework"),
  row(73_010, "Rework settlement job", { changedAt: "2026-11-25T10:00:00Z" }),
  row(73_100, "Fix settlement report", { category: "Completed", state: "Done" }),
  row(74_001, "Holiday calendar"),
];

describe("matchItems", () => {
  const entries = searchable(rows);

  it("matches an id exactly first, then ids that start with the number", () => {
    expect(matchItems(entries, "73001").map((match) => match.id)).toStrictEqual([73_001]);
    expect(matchItems(entries, "#7300").map((match) => match.id)).toStrictEqual([73_001]);
    expect(matchItems(entries, "730").map((match) => match.id)).toStrictEqual([73_010, 73_001]);
  });

  it("matches titles holding every word, unfinished first, and never fuzzily", () => {
    expect(matchItems(entries, "settlement").map((match) => match.id)).toStrictEqual([
      73_001, 73_010, 73_100,
    ]);
    expect(matchItems(entries, "rework SETTLEMENT").map((match) => match.id)).toStrictEqual([
      73_010, 73_001,
    ]);
    expect(matchItems(entries, "setlement")).toHaveLength(0);
    expect(matchItems(entries, "   ")).toHaveLength(0);
  });

  it("draws at most the limit, and stays quick over 5,000 rows", () => {
    const many = searchable(
      Array.from({ length: 5000 }, (_, index) =>
        row(80_000 + index, `Task ${String(index)} report`),
      ),
    );
    const started = performance.now();
    for (const query of ["r", "re", "rep", "repo", "report", "8", "80", "800"]) {
      expect(matchItems(many, query).length).toBeLessThanOrEqual(12);
    }
    expect(performance.now() - started).toBeLessThan(400);
  });
});

function sprint(name: string, start: string, bucket: IterationOutput["bucket"]): IterationOutput {
  return { bucket, finish: start, name, path: `Ledger\\${name}`, start };
}

describe("words and sprints", () => {
  it("reads a search as lower-case words", () => {
    expect(wordsOf("  #Fix  Ladder ")).toStrictEqual(["fix", "ladder"]);
    expect(holds("Avery Chen", "chen av")).toBe(true);
    expect(holds("Avery Chen", "chan")).toBe(false);
  });

  it("puts the current sprint first, then the coming ones, then the past newest first", () => {
    const ordered = sprintsInOrder([
      sprint("Sprint 22", "2026-10-26", "past"),
      sprint("Sprint 25", "2026-12-07", "future"),
      sprint("Sprint 23", "2026-11-09", "past"),
      sprint("Sprint 24", "2026-11-23", "current"),
      sprint("Sprint 26", "2026-12-21", "future"),
      { bucket: "backlog", finish: null, name: "Ledger", path: "Ledger", start: null },
    ]);
    expect(ordered.map((entry) => entry.name)).toStrictEqual([
      "Sprint 24",
      "Sprint 25",
      "Sprint 26",
      "Sprint 23",
      "Sprint 22",
    ]);
  });
});
