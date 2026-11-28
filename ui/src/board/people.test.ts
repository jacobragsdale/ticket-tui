/* A person's load, as their name's hover card shows it, counted from the board's rows. */

import { expect, test } from "vite-plus/test";

import { inProgressByPerson } from "#board/badges.ts";
import {
  inProgressWork,
  isContainer,
  knownPerson,
  loadParts,
  neighbours,
  personLoad,
} from "#board/people.ts";
import { rowOf } from "#board/row-sample.ts";

const rows = [
  rowOf({ assignee: "Avery Chen", category: "Proposed", id: 1 }),
  rowOf({ age: 2, assignee: "Avery Chen", category: "InProgress", id: 2 }),
  rowOf({ age: 6, assignee: "Avery Chen", category: "InProgress", id: 3, quiet: 6 }),
  rowOf({ age: 4, assignee: "Avery Chen", category: "InProgress", code: "open", id: 4 }),
  rowOf({ age: 1, assignee: "Avery Chen", blocked: true, category: "InProgress", id: 5 }),
  rowOf({ assignee: "Avery Chen", category: "Completed", id: 6 }),
  rowOf({ assignee: "Avery Chen", category: "Removed", id: 7 }),
  rowOf({ age: 3, assignee: "Blake Okoro", category: "InProgress", id: 8 }),
  rowOf({ assignee: null, category: "Proposed", id: 9 }),
  rowOf({ assignee: null, category: "Proposed", id: 10 }),
];

test("counts a person's open work by workflow column, review apart from doing", () => {
  expect(personLoad(rows, "Avery Chen")).toEqual({
    blocked: 1,
    doing: 3,
    quiet: 1,
    review: 1,
    todo: 1,
    wip: 4,
  });
});

test("leaves out finished and removed work", () => {
  const load = personLoad(rows, "Avery Chen");
  expect(load.todo + load.doing + load.review).toBe(5);
});

test("counts nobody's work for no name", () => {
  expect(personLoad(rows, null)).toEqual({
    blocked: 0,
    doing: 0,
    quiet: 0,
    review: 0,
    todo: 2,
    wip: 0,
  });
});

test("is all zeros for someone with no work", () => {
  expect(personLoad(rows, "Dana Ruiz").wip).toBe(0);
});

test("draws a load as to do, doing and in review, in workflow order", () => {
  expect(loadParts(personLoad(rows, "Avery Chen")).map((part) => [part.key, part.count])).toEqual([
    ["todo", 1],
    ["doing", 3],
    ["review", 1],
  ]);
});

const containers = [
  rowOf({ assignee: "Avery Chen", category: "InProgress", id: 11, type: "Epic" }),
  rowOf({ assignee: "Avery Chen", category: "InProgress", id: 12, type: "Feature" }),
  rowOf({ assignee: "Avery Chen", category: "Proposed", id: 13, type: "Feature" }),
  // A custom container type the page does not name: in progress with no age, as the server sends one.
  rowOf({ assignee: "Avery Chen", category: "InProgress", id: 14, type: "Programme" }),
];

test("leaves containers out of a load: an Epic or a Feature is in progress while its children are", () => {
  expect(personLoad([...rows, ...containers], "Avery Chen")).toEqual(
    personLoad(rows, "Avery Chen"),
  );
  expect(containers.every((row) => isContainer(row))).toBe(true);
  expect(containers.some((row) => inProgressWork(row))).toBe(false);
});

test("the sidebar counts work in progress as the hover card does", () => {
  const all = [...rows, ...containers];
  const counts = inProgressByPerson(all);
  expect(counts.get("Avery Chen")).toBe(personLoad(all, "Avery Chen").wip);
  expect(counts.get("Blake Okoro")).toBe(1);
  expect(counts.has("Dana Ruiz")).toBe(false);
});

test("walks the roster in order, with nobody past either end", () => {
  const roster = ["Avery Chen", "Blake Okoro", "Casey Nguyen"];
  expect(neighbours(roster, "Blake Okoro")).toEqual({
    next: "Casey Nguyen",
    previous: "Avery Chen",
  });
  expect(neighbours(roster, "Avery Chen").previous).toBeUndefined();
  expect(neighbours(roster, "Casey Nguyen").next).toBeUndefined();
  expect(neighbours(roster, "Nobody")).toEqual({ next: undefined, previous: undefined });
});

test("knows a person by name whatever the case, and nobody else", () => {
  expect(knownPerson(["Avery Chen"], "avery chen")).toBe("Avery Chen");
  expect(knownPerson(["Avery Chen"], "Avery")).toBeUndefined();
});
