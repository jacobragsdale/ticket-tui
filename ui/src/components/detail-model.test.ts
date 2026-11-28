/* What the details make of an item's answer: one timeline of comments and grouped changes, the states as parts of a
 * bar with the working days since the start, siblings in order, votes in words, and long fields read into blocks. */

import { describe, expect, test } from "vite-plus/test";

import type { ChangeOutput, CommentOutput, RowOutput, TransitionOutput } from "#api/client.ts";
import {
  branchName,
  buildFailed,
  groupChanges,
  pullRequestWord,
  siblingsOf,
  timeline,
  visits,
  voteOf,
  workingDaysSinceStart,
} from "#components/detail-model.ts";
import { isLong, proseBlocks, proseRuns } from "#components/detail-prose-model.ts";
import { rowOf } from "#board/row-sample.ts";

function change(
  revision: number,
  at: string,
  field: string,
  by: string | null = "Avery Chen",
): ChangeOutput {
  return { changedAt: at, changedBy: by, field, newValue: "b", oldValue: "a", revision };
}

function comment(id: number, at: string): CommentOutput {
  return { author: "Jordan Lee", createdAt: at, id, text: `comment ${String(id)}` };
}

const history = [
  change(2, "2026-11-02T09:00:00Z", "State"),
  change(2, "2026-11-02T09:00:00Z", "Assigned To"),
  change(3, "2026-11-04T09:00:00Z", "Priority", "Jordan Lee"),
  change(4, "2026-11-06T09:00:00Z", "State"),
];
const comments = [comment(1, "2026-11-03T09:00:00Z"), comment(2, "2026-11-06T09:00:00Z")];

describe("grouping changes", () => {
  test("puts one revision's changes by one person in one group, in order", () => {
    const groups = groupChanges(history);
    expect(groups.map((group) => group.revision)).toEqual([2, 3, 4]);
    expect(groups[0]?.changes.map((entry) => entry.field)).toEqual(["State", "Assigned To"]);
    expect(groups[1]?.by).toBe("Jordan Lee");
  });

  test("splits a revision when the person changes within it", () => {
    const groups = groupChanges([
      change(5, "2026-11-07T09:00:00Z", "State", "A"),
      change(5, "2026-11-07T09:00:00Z", "Tags", "B"),
    ]);
    expect(groups).toHaveLength(2);
  });

  test("is empty for no history", () => {
    expect(groupChanges([])).toEqual([]);
  });
});

describe("the timeline", () => {
  test("merges comments and changes, newest first by default", () => {
    const entries = timeline(comments, history);
    expect(entries.map((entry) => entry.key)).toEqual(["c2", "r4-2", "r3-1", "c1", "r2-0"]);
  });

  test("lists oldest first when asked, a change before a comment at the same instant", () => {
    const entries = timeline(comments, history, "oldest");
    expect(entries.map((entry) => entry.key)).toEqual(["r2-0", "c1", "r3-1", "r4-2", "c2"]);
  });

  test("narrows to comments or to changes", () => {
    expect(timeline(comments, history, "newest", "comments").map((entry) => entry.kind)).toEqual([
      "comment",
      "comment",
    ]);
    expect(timeline(comments, history, "oldest", "changes")).toHaveLength(3);
  });
});

function transition(
  state: string,
  category: TransitionOutput["category"],
  days: number,
  to: string | null = "2026-11-10T09:00:00Z",
): TransitionOutput {
  return { category, days, from: "2026-11-01T09:00:00Z", state, to };
}

describe("the states it has been in", () => {
  test("are one part per visit, keyed apart when a state comes back", () => {
    const parts = visits([
      transition("To Do", "Proposed", 3),
      transition("Doing", "InProgress", 4),
      transition("To Do", "Proposed", 1),
      transition("Doing", "InProgress", 2, null),
    ]);
    expect(parts.map((part) => part.state)).toEqual(["To Do", "Doing", "To Do", "Doing"]);
    expect(new Set(parts.map((part) => part.key)).size).toBe(4);
    expect(parts.at(-1)?.to).toBeNull();
  });

  test("count working days from the first move into progress", () => {
    expect(
      workingDaysSinceStart([
        transition("To Do", "Proposed", 3),
        transition("Doing", "InProgress", 4),
        transition("To Do", "Proposed", 1),
        transition("Doing", "InProgress", 2, null),
      ]),
    ).toBe(7);
  });

  test("stop counting where finished work finished", () => {
    expect(
      workingDaysSinceStart([
        transition("To Do", "Proposed", 3),
        transition("Doing", "InProgress", 4),
        transition("Done", "Completed", 9, null),
      ]),
    ).toBe(4);
  });

  test("are none for work never started", () => {
    expect(workingDaysSinceStart([transition("To Do", "Proposed", 3, null)])).toBeNull();
    expect(workingDaysSinceStart([])).toBeNull();
  });
});

function row(id: number, parent: number | null): RowOutput {
  return rowOf({ id, parent });
}

describe("siblings", () => {
  const rows = [row(5, 1), row(3, 1), row(9, 1), row(4, 2), row(7, null)];

  test("are the rows under the same parent, in id order", () => {
    const found = siblingsOf(rows, row(5, 1));
    expect(found.previous?.id).toBe(3);
    expect(found.next?.id).toBe(9);
    expect(found.count).toBe(3);
  });

  test("have no previous at the first and no next at the last", () => {
    expect(siblingsOf(rows, row(3, 1)).previous).toBeUndefined();
    expect(siblingsOf(rows, row(9, 1)).next).toBeUndefined();
  });

  test("are none without a parent", () => {
    expect(siblingsOf(rows, row(7, null))).toEqual({
      count: 0,
      next: undefined,
      previous: undefined,
    });
  });
});

describe("pull requests", () => {
  test("say a vote in words and as a mark", () => {
    expect(voteOf(10)).toEqual({ mark: "approved", words: "approved" });
    expect(voteOf(5).mark).toBe("approved");
    expect(voteOf(-5)).toEqual({ mark: "waiting", words: "waiting for the author" });
    expect(voteOf(-10).mark).toBe("rejected");
    expect(voteOf(0).mark).toBe("none");
  });

  test("call an active draft a draft", () => {
    expect(pullRequestWord("active", true)).toBe("draft");
    expect(pullRequestWord("completed", false)).toBe("completed");
  });

  test("know a failed build and a branch's short name", () => {
    expect(buildFailed("failed")).toBe(true);
    expect(buildFailed("succeeded")).toBe(false);
    expect(buildFailed(null)).toBe(false);
    expect(branchName("refs/heads/users/avery/73008")).toBe("users/avery/73008");
  });
});

describe("long fields", () => {
  test("read paragraphs, headings and lists", () => {
    expect(
      proseBlocks(
        "Why it matters.\nSecond line.\n\n## Steps\n- one\n- two\n  more\n\n1. first\n2. second",
      ),
    ).toEqual([
      { kind: "paragraph", text: "Why it matters.\nSecond line." },
      { kind: "heading", text: "Steps" },
      { items: ["one", "two more"], kind: "list", ordered: false },
      { items: ["first", "second"], kind: "list", ordered: true },
    ]);
  });

  test("read bold, code and http links in a line, nothing else as a link", () => {
    expect(
      proseRuns(
        "Run **now** with `cargo` per [the doc](https://example.com/a) or [x](javascript:alert)",
      ),
    ).toEqual([
      { kind: "text", text: "Run " },
      { kind: "bold", text: "now" },
      { kind: "text", text: " with " },
      { kind: "code", text: "cargo" },
      { kind: "text", text: " per " },
      { href: "https://example.com/a", kind: "link", text: "the doc" },
      { kind: "text", text: " or [x](javascript:alert)" },
    ]);
  });

  test("fold when long", () => {
    expect(isLong("short")).toBe(false);
    expect(isLong("x".repeat(700))).toBe(true);
    expect(isLong("a\nb\nc\nd\ne\nf\ng\nh\ni")).toBe(true);
  });
});
