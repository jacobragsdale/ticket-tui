/* Team's cards, lane figures and team-level figures, counted from rows as the queries behind them match. */

import { expect, test } from "vite-plus/test";

import { rowOf } from "#board/row-sample.ts";
import { snapshotOf, sprint } from "#board/team-sample.ts";
import {
  hoursToday,
  laneFigures,
  personQueries,
  teamCards,
  teamSummary,
} from "#board/team-board.ts";

const now = Date.parse("2026-11-27T12:00:00Z");
const current = sprint("Sprint 24");

const rows = [
  rowOf({ age: 3, assignee: "Avery Chen", category: "InProgress", id: 1 }),
  rowOf({ age: 6, assignee: "Avery Chen", category: "InProgress", code: "open", id: 2, quiet: 6 }),
  rowOf({ age: 2, assignee: "Avery Chen", blocked: true, category: "InProgress", id: 3 }),
  rowOf({ assignee: "Avery Chen", category: "InProgress", id: 4, type: "Epic" }),
  rowOf({
    assignee: "Avery Chen",
    category: "Completed",
    changedAt: "2026-11-26T12:00:00Z",
    id: 5,
  }),
  rowOf({
    assignee: "Avery Chen",
    category: "Completed",
    changedAt: "2026-11-01T12:00:00Z",
    id: 6,
  }),
  rowOf({ assignee: null, category: "Proposed", id: 7 }),
  rowOf({ age: 1, assignee: "Blake Okoro", category: "InProgress", code: "approved", id: 8 }),
  rowOf({
    assignee: "Blake Okoro",
    category: "Proposed",
    id: 9,
    iteration: sprint("Sprint 23"),
  }),
  rowOf({ assignee: "Someone Else", category: "Proposed", id: 10 }),
];

test("puts the roster's work on the board, containers and old finished work left out, blocked work on hold", () => {
  const cards = teamCards(snapshotOf({ rows }), current, false, now);
  expect(cards.map((card) => card.row.id).toSorted((left, right) => left - right)).toEqual([
    1, 2, 3, 5, 8,
  ]);
  expect(cards.at(-1)?.row.id).toBe(3);
  expect(cards.find((card) => card.row.id === 3)?.section).toBe("On hold");
  expect(cards.find((card) => card.row.id === 2)?.column).toBe("review");
});

test("hides finished work and shows every sprint when asked", () => {
  const ids = teamCards(snapshotOf({ rows }), undefined, true, now).map((card) => card.row.id);
  expect(ids).toContain(9);
  expect(ids).not.toContain(5);
});

test("a lane counts its person's work in progress as the sidebar does", () => {
  expect(laneFigures(rows, "Avery Chen")).toEqual({ blocked: 1, quiet: 1, wip: 3 });
});

test("the team's figures count what their queries list", () => {
  const summary = teamSummary(snapshotOf({ rows }), now);
  expect(summary.inProgress).toEqual({ count: 4, query: "is:started" });
  expect(summary.review.count).toBe(2);
  expect(summary.waitingVotes.count).toBe(1);
  expect(summary.blocked.count).toBe(1);
  expect(summary.quiet.count).toBe(1);
  expect(summary.unowned.count).toBe(1);
  expect(summary.finished).toEqual({ count: 1, finished: true, query: "is:finished changed:<3d" });
});

test("a person's queries name them as the grammar quotes a name", () => {
  expect(personQueries("Avery Chen").quiet).toBe('assignee:"Avery Chen" is:quiet is:started');
});

test("today's hours show only with a time system and a day that requires any", () => {
  const day = { entries: [], known: true, logged: 4, off: false, proposed: [], required: 8 };
  const hours = {
    blockHours: 1,
    configured: true,
    dates: ["2026-11-27"],
    dayHours: 8,
    error: null,
    me: null,
    othersVisible: true,
    people: [{ days: [{ ...day, date: "2026-11-27" }], person: "Avery Chen" }],
    timeOffTask: null,
    today: "2026-11-27",
  };
  expect(hoursToday(hours, "Avery Chen")).toEqual({ logged: 4, required: 8 });
  expect(hoursToday(hours, "Blake Okoro")).toBeUndefined();
  expect(hoursToday({ ...hours, configured: false }, "Avery Chen")).toBeUndefined();
});
