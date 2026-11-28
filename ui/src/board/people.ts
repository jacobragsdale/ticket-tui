/* One person's load, as a name's hover card, the sidebar and Team's lane header show it: their open work by workflow
 * column, how much of it is work in progress against the team's soft limit, how much has gone quiet and how much is
 * blocked. Counted from the rows the page already holds, by one rule, so the three places say the same number.
 *
 * Containers are left out. An Epic, a Feature or an Initiative is "in progress" while anything under it is, so it
 * says nothing about whether the person is busy: the server gives it no age (`src/signals.rs`, "Containers have no
 * age" in the plan), and a not-started one is known by its type, as the server names them. */

import type { RowOutput } from "#api/client.ts";
import { columnOf, faded } from "#board/rows.ts";

/** The work item types that hold other work rather than being worked, as `src/signals.rs` names them. */
const containerTypes: ReadonlySet<string> = new Set(["epic", "feature", "initiative"]);

/** Whether a row holds other work rather than being worked: a container type, or in progress with no age, which the
 * server gives only a container. */
function isContainer(row: RowOutput): boolean {
  if (containerTypes.has(row.type.toLowerCase())) {
    return true;
  }
  const column = columnOf(row);
  return (column === "doing" || column === "review") && row.age === null;
}

/** Whether a row is someone's work in progress, as the soft limit counts it: Doing or In review, and not a
 * container. The query `is:started` lists the same rows. */
function inProgressWork(row: RowOutput): boolean {
  const column = columnOf(row);
  return (column === "doing" || column === "review") && !isContainer(row);
}

interface PersonLoad {
  /** Open work not started. */
  readonly todo: number;
  /** Work in progress with no pull request in review. */
  readonly doing: number;
  /** Work in progress with a pull request in review. */
  readonly review: number;
  /** Work in progress, Doing and In review together, which the soft limit counts. */
  readonly wip: number;
  /** Work in progress that has gone quiet. */
  readonly quiet: number;
  /** Open work that is blocked. */
  readonly blocked: number;
}

/** The load of the person named, or of nobody's work for `null`. Finished, removed and container rows are left out. */
function personLoad(rows: readonly RowOutput[], name: string | null): PersonLoad {
  const open = rows.flatMap((row) => {
    const column = row.assignee === name && !isContainer(row) ? columnOf(row) : undefined;
    return column === undefined || column === "done" ? [] : [{ column, row }];
  });
  const count = (test: (entry: (typeof open)[number]) => boolean): number =>
    open.filter((entry) => test(entry)).length;
  const doing = count((entry) => entry.column === "doing");
  const review = count((entry) => entry.column === "review");
  return {
    blocked: count((entry) => entry.row.blocked),
    doing,
    quiet: count((entry) => faded(entry.row)),
    review,
    todo: count((entry) => entry.column === "todo"),
    wip: doing + review,
  };
}

/** The parts of a load a bar draws, in workflow order, each with its count. */
function loadParts(load: PersonLoad): readonly {
  readonly key: "todo" | "doing" | "review";
  readonly label: string;
  readonly count: number;
}[] {
  return [
    { count: load.todo, key: "todo", label: "To do" },
    { count: load.doing, key: "doing", label: "Doing" },
    { count: load.review, key: "review", label: "In review" },
  ];
}

/** The people before and after `name` in the roster, for walking the team; none past either end. */
function neighbours(
  roster: readonly string[],
  name: string,
): { readonly previous: string | undefined; readonly next: string | undefined } {
  const at = roster.indexOf(name);
  return {
    next: at === -1 ? undefined : roster[at + 1],
    previous: at <= 0 ? undefined : roster[at - 1],
  };
}

/** The name as the roster or the people list spells it, matched without regard to case; `undefined` for nobody the
 * mirror knows. */
function knownPerson(people: readonly string[], name: string): string | undefined {
  const wanted = name.toLowerCase();
  return people.find((person) => person.toLowerCase() === wanted);
}

interface PersonWords {
  /** A heading's or a link's word, as Today's "My work" and the header's "My hours": "Their", or "My". */
  readonly Heading: string;
  /** The same inside a link's words: "their", or "my". */
  readonly heading: string;
  /** A sentence's, as Today speaks to me: "their", or "your". */
  readonly possessive: string;
  /** "them", or "you". */
  readonly object: string;
}

/** The words a page uses for a person: "their" and "them", or, when the person is me, "My" in a heading or a link and
 * "your" and "you" in a sentence, as Today words it. */
function personWords(me: boolean): PersonWords {
  return me
    ? { Heading: "My", heading: "my", object: "you", possessive: "your" }
    : { Heading: "Their", heading: "their", object: "them", possessive: "their" };
}

export {
  inProgressWork,
  isContainer,
  knownPerson,
  loadParts,
  neighbours,
  personLoad,
  personWords,
  type PersonLoad,
  type PersonWords,
};
