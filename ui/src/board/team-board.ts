/* What Team draws, worked out from the rows the page holds: the cards in each person's lane, each lane's figures, and
 * the team-level counts in the strip above the board. Each count comes with the query that lists the same rows, so a
 * tile, a lane's count and Items opened from either say the same number. */

import type { HoursOutput, RowOutput, SnapshotOutput } from "#api/client.ts";
import { filterQuery } from "#board/filters.ts";
import { inProgressWork, isContainer, personLoad } from "#board/people.ts";
import { columnOf, faded, isOpen } from "#board/rows.ts";
import type { WorkflowColumn } from "#board/rows.ts";

/** Days finished work stays in Done. */
const doneShownFor = 3;
const dayMs = 86_400_000;

interface TeamCard {
  readonly id: string;
  readonly column: WorkflowColumn;
  /** The person's lane; none on a board of one person's work. */
  readonly lane: string | undefined;
  readonly section?: string;
  readonly row: RowOutput;
}

/** The sprint a Team address names: the current one for none, every one for `all`. */
function sprintOf(snapshot: SnapshotOutput, sprint: string): string | undefined {
  if (sprint === "all") {
    return undefined;
  }
  return sprint === ""
    ? snapshot.iterations.find((iteration) => iteration.bucket === "current")?.path
    : sprint;
}

/** Whether a row is on the board: open, or finished in the last three days. */
function shown(row: RowOutput, hideDone: boolean, now: number): boolean {
  if (row.category === "Removed") {
    return false;
  }
  if (row.category === "Completed") {
    return !hideDone && now - Date.parse(row.changedAt) < doneShownFor * dayMs;
  }
  return true;
}

/** The board's cards: the roster's work in the sprint, plus whatever they have in progress from any sprint, blocked
 * work in an on-hold strip at the foot of Doing. Containers stay off the board, as they stay out of its counts. */
function teamCards(
  snapshot: SnapshotOutput,
  sprint: string | undefined,
  hideDone: boolean,
  now = Date.now(),
): readonly TeamCard[] {
  const people = new Set(snapshot.roster);
  return snapshot.rows
    .filter((row) => row.assignee !== null && people.has(row.assignee) && !isContainer(row))
    .filter((row) => sprint === undefined || row.iteration === sprint || inProgressWork(row))
    .filter((row) => shown(row, hideDone, now))
    .flatMap((row) => {
      const column = columnOf(row);
      if (column === undefined || row.assignee === null) {
        return [];
      }
      const held = column === "doing" && row.blocked;
      return [
        {
          column,
          id: String(row.id),
          lane: row.assignee,
          row,
          ...(held ? { section: "On hold" } : {}),
        },
      ];
    })
    .toSorted(
      (left, right) => Number(left.section !== undefined) - Number(right.section !== undefined),
    );
}

/** One lane's header figures: the person's work in progress, quiet and blocked, from all their rows, as the sidebar
 * and the hover card count them, whatever sprint the board shows. */
interface LaneFigures {
  readonly wip: number;
  readonly quiet: number;
  readonly blocked: number;
}

function laneFigures(rows: readonly RowOutput[], name: string): LaneFigures {
  const load = personLoad(rows, name);
  return { blocked: load.blocked, quiet: load.quiet, wip: load.wip };
}

/** Work in review: in progress with a pull request drafted, open, approved or failing, as Team's In review column. */
const reviewQuery = "is:started code:open,draft,approved,failing";

/** The queries behind a person's counts, as Items reads them. */
function personQueries(name: string): {
  readonly open: string;
  readonly wip: string;
  readonly review: string;
  readonly quiet: string;
  readonly blocked: string;
} {
  const who = filterQuery("assignee", name);
  return {
    blocked: `${who} is:blocked is:open`,
    open: `${who} is:open`,
    quiet: `${who} is:quiet is:started`,
    review: `${who} ${reviewQuery}`,
    wip: `${who} is:started`,
  };
}

/** A team-level figure: how many, the query that lists them, and whether Items must show finished work for it. */
interface Figure {
  readonly count: number;
  readonly query: string;
  readonly finished?: boolean;
}

interface TeamSummary {
  readonly inProgress: Figure;
  readonly review: Figure;
  /** In review with a pull request still waiting on its votes. */
  readonly waitingVotes: Figure;
  readonly blocked: Figure;
  readonly quiet: Figure;
  readonly unowned: Figure;
  readonly finished: Figure;
}

function inReview(row: RowOutput): boolean {
  return inProgressWork(row) && columnOf(row) === "review";
}

/** The strip's counts, over every row the mirror holds, each counted as its query matches. */
function teamSummary(snapshot: SnapshotOutput, now = Date.now()): TeamSummary {
  const { rows } = snapshot;
  // Every team's current sprint, as `iteration:@current` matches them, whatever the case.
  const current = new Set(
    snapshot.iterations
      .filter((iteration) => iteration.bucket === "current")
      .map((iteration) => iteration.path.toLowerCase()),
  );
  const count = (test: (row: RowOutput) => boolean): number =>
    rows.filter((row) => test(row)).length;
  return {
    blocked: { count: count((row) => row.blocked && isOpen(row)), query: "is:blocked is:open" },
    finished: {
      count: count((row) => !isOpen(row) && now - Date.parse(row.changedAt) < doneShownFor * dayMs),
      finished: true,
      query: `is:finished changed:<${String(doneShownFor)}d`,
    },
    inProgress: { count: count((row) => row.age !== null), query: "is:started" },
    quiet: { count: count((row) => faded(row)), query: "is:quiet is:started" },
    review: { count: count(inReview), query: reviewQuery },
    unowned: {
      count: count(
        (row) => current.has(row.iteration.toLowerCase()) && row.assignee === null && isOpen(row),
      ),
      query: "iteration:@current assignee:@none is:open",
    },
    waitingVotes: {
      count: count((row) => inReview(row) && row.code === "open"),
      query: "is:started code:open",
    },
  };
}

/** A person's hours today against what the day requires, once a time system is set up and the day requires any. */
function hoursToday(
  hours: HoursOutput | undefined,
  name: string,
): { readonly logged: number; readonly required: number } | undefined {
  if (hours?.configured !== true) {
    return undefined;
  }
  const day = hours.people
    .find((person) => person.person === name)
    ?.days.find((entry) => entry.date === hours.today);
  return day === undefined || day.required === 0 || !day.known
    ? undefined
    : { logged: day.logged, required: day.required };
}

export {
  doneShownFor,
  hoursToday,
  laneFigures,
  personQueries,
  reviewQuery,
  sprintOf,
  teamCards,
  teamSummary,
  type Figure,
  type LaneFigures,
  type TeamCard,
  type TeamSummary,
};
