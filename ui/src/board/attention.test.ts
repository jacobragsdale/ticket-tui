/* How Attention counts, filters and groups its entries, and names each reason as a chip. */

import { describe, expect, test } from "vite-plus/test";

import type { AttentionEntryOutput } from "#api/client.ts";
import {
  chipOf,
  filteredLines,
  groupLines,
  personCounts,
  reasonCounts,
  statusCounts,
} from "#board/attention.ts";
import type { AttentionFilter } from "#board/attention.ts";

function entry(over: Partial<AttentionEntryOutput>): AttentionEntryOutput {
  return {
    item: 1,
    label: "",
    person: "Avery Chen",
    reason: "quiet",
    rule: "",
    status: "open",
    subject: "1",
    until: null,
    ...over,
  };
}

const entries = [
  entry({ label: "Stuck 10d (past the 85th percentile, 9d)", reason: "stuck" }),
  entry({ label: "Quiet 5 working days", reason: "quiet" }),
  entry({ item: 2, label: "Carried 2 sprints", reason: "carried", subject: "2" }),
  entry({ item: 3, person: "Blake Okoro", reason: "quiet", subject: "3" }),
  entry({ item: 4, person: "Blake Okoro", reason: "blocked", status: "snoozed", subject: "4" }),
  entry({
    item: null,
    label: "5 in progress, past the limit of 2",
    reason: "overLimit",
    subject: "person:Avery Chen",
  }),
];

const open: AttentionFilter = { person: undefined, reason: undefined, status: "open" };

describe("the filters", () => {
  test("keep an item's every reason on its line when any matches", () => {
    const lines = filteredLines(entries, { ...open, reason: "stuck" });
    expect(lines.map((line) => line.key)).toEqual(["1"]);
    expect(lines[0]?.entries.map((each) => each.reason)).toEqual(["stuck", "quiet"]);
  });

  test("narrow to a person and a status", () => {
    expect(
      filteredLines(entries, { ...open, person: "Blake Okoro" }).map((line) => line.key),
    ).toEqual(["3"]);
    expect(filteredLines(entries, { ...open, status: "snoozed" }).map((line) => line.key)).toEqual([
      "4",
    ]);
  });
});

describe("the counts", () => {
  test("count each reason's entries under the person filter", () => {
    const counts = new Map(reasonCounts(entries, open).map((each) => [each.reason, each.count]));
    expect(counts.get("quiet")).toBe(2);
    expect(counts.get("blocked")).toBe(0);
    const avery = new Map(
      reasonCounts(entries, { ...open, person: "Avery Chen" }).map((each) => [
        each.reason,
        each.count,
      ]),
    );
    expect(avery.get("quiet")).toBe(1);
  });

  test("count each person's lines under the reason filter", () => {
    expect(personCounts(entries, open)).toEqual([
      { count: 3, person: "Avery Chen" },
      { count: 1, person: "Blake Okoro" },
    ]);
    expect(personCounts(entries, { ...open, reason: "quiet" })).toEqual([
      { count: 1, person: "Avery Chen" },
      { count: 1, person: "Blake Okoro" },
    ]);
  });

  test("count the lines in each status", () => {
    expect(statusCounts(entries)).toEqual({ acked: 0, open: 4, snoozed: 1 });
  });
});

describe("grouping", () => {
  test("by person keeps each person's lines together", () => {
    const groups = groupLines(filteredLines(entries, open), "person");
    expect(groups.map((group) => [group.key, group.lines.length])).toEqual([
      ["Avery Chen", 3],
      ["Blake Okoro", 1],
    ]);
  });

  test("by reason puts a line under each of its reasons, worst first", () => {
    const groups = groupLines(filteredLines(entries, open), "reason");
    expect(groups.map((group) => group.key)).toEqual(["stuck", "quiet", "carried", "overLimit"]);
    const keys = groups.flatMap((group) => group.lines.map((line) => line.key));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("a reason's chip", () => {
  test("is short, with the number of days, and keeps the server's words in its title", () => {
    expect(chipOf(entries[0] ?? entry({}))).toEqual({
      text: "Stuck 10d",
      title: "Stuck 10d (past the 85th percentile, 9d)",
      tone: "destructive",
    });
    expect(chipOf(entry({ label: "Quiet 5 working days" })).text).toBe("Quiet 5d");
    expect(chipOf(entry({ label: "Carried 2 sprints", reason: "carried" })).text).toBe(
      "Carried 2×",
    );
  });

  test("calls a failing pull request out as destructive, a review waiting as a warning", () => {
    expect(chipOf(entry({ label: "PR !802 failing", reason: "review" }))).toMatchObject({
      text: "PR failing",
      tone: "destructive",
    });
    expect(chipOf(entry({ label: "In review 4d, 0 of 1 votes", reason: "review" }))).toMatchObject({
      text: "Review 4d",
      tone: "warning",
    });
  });

  test("keeps work in no sprint quiet", () => {
    expect(chipOf(entry({ label: "Assigned, in no sprint", reason: "unplanned" }))).toMatchObject({
      text: "No sprint",
      tone: "quiet",
    });
  });
});
