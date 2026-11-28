/* One sprint as the server reads it, asked again whenever the rows change: scope, states, each person against
 * capacity, and the lists behind every figure; and what the Sprint page works out from it: the scope split into parts
 * that add up, a list narrowed to one person, the ideal line of its burn-up, its dates in words, and the query that
 * lists any of it on Items. */

import { isApiError } from "@basis/ui";

import { getSprint } from "#api/client.ts";
import type { IterationOutput, RowOutput, SprintOutput } from "#api/client.ts";
import { filterQuery } from "#board/filters.ts";
import { useSeqQuery } from "#board/seq-query.ts";
import { shortDay } from "#components/viz/scale.ts";

/** The lists a figure on the Sprint page opens: the server's, and three it splits scope into so the parts of the scope
 * bar add up (planned and added each without what was carried in, and carried once). */
const sprintLists = [
  "planned",
  "added",
  "carried",
  "carriedTwice",
  "removed",
  "todo",
  "doing",
  "review",
  "done",
  "noActivity",
  "leftovers",
  "plannedNew",
  "addedNew",
  "carriedOnce",
] as const;

type SprintList = (typeof sprintLists)[number];

const sprintListLabels: Readonly<Record<SprintList, string>> = {
  added: "Added after start",
  addedNew: "Added after start, new",
  carried: "Carried over",
  carriedOnce: "Carried over once",
  carriedTwice: "Carried 2+",
  doing: "Doing",
  done: "Done",
  leftovers: "Leftovers from earlier sprints",
  noActivity: "In the sprint, no activity",
  planned: "Planned",
  plannedNew: "Planned, new",
  removed: "Removed",
  review: "In review",
  todo: "To do",
};

/** The four workflow states a sprint's work is counted in, in order. */
const stateLists = ["todo", "doing", "review", "done"] as const;
type StateList = (typeof stateLists)[number];

function without(ids: readonly number[], left: readonly number[]): readonly number[] {
  const out = new Set(left);
  return ids.filter((id) => !out.has(id));
}

function idsOf(sprint: SprintOutput, list: SprintList): readonly number[] {
  const { scope } = sprint;
  const once = without(scope.carried, scope.carriedTwice);
  const lists: Readonly<Record<SprintList, readonly number[]>> = {
    ...scope,
    ...sprint.states,
    addedNew: without(scope.added, scope.carried),
    carriedOnce: once,
    leftovers: sprint.leftovers,
    noActivity: sprint.noActivity,
    plannedNew: without(scope.planned, scope.carried),
  };
  return lists[list];
}

/** The address's word for unassigned work in the `person` parameter. */
const nobody = "@none";

/** A person as the address names them: their name, or `@none` for unassigned work. */
function personKey(person: string | null): string {
  return person ?? nobody;
}

/** A list's ids narrowed to one person's work, by the rows' assignees; every id when no person is named. An id the
 * page holds no row for is left out once a person is named. */
function idsFor(
  sprint: SprintOutput,
  list: SprintList,
  person: string | undefined,
  byId: ReadonlyMap<number, RowOutput>,
): readonly number[] {
  const ids = idsOf(sprint, list);
  if (person === undefined) {
    return ids;
  }
  return ids.filter((id) => {
    const row = byId.get(id);
    return row !== undefined && personKey(row.assignee) === person;
  });
}

/** Whether a list holds finished work, which Items hides unless asked. */
function holdsFinished(list: SprintList): boolean {
  return !(["todo", "doing", "review", "leftovers", "noActivity"] as const).some(
    (open) => open === list,
  );
}

/** The query that lists exactly these work items on Items, each once and in order, `id:1,2,3`; none for no ids. */
function idsQuery(ids: readonly number[]): string | undefined {
  const unique = [...new Set(ids)].toSorted((left, right) => left - right);
  return unique.length === 0 ? undefined : `id:${unique.join(",")}`;
}

/** The query that lists the sprint's work: `iteration:"Ledger\\Sprint 24"`, its backslash doubled inside quotes. */
function sprintQuery(path: string): string {
  return filterQuery("iteration", path);
}

/** The share of the sprint's work that is done, from 0 to 1; undefined when it holds none. */
function doneShare(sprint: SprintOutput): number | undefined {
  const total = stateLists.reduce((sum, list) => sum + sprint.states[list].length, 0);
  return total === 0 ? undefined : sprint.states.done.length / total;
}

/** A calendar day of an API date-time: `2026-11-23T00:00:00Z` is `2026-11-23`. */
function dayText(value: string): string {
  return value.slice(0, "YYYY-MM-DD".length);
}

/** An API date-time's day: `24 Nov`. */
function dayWords(value: string): string {
  return shortDay(Temporal.PlainDate.from(dayText(value)));
}

/** A sprint's dates in words: `23 Nov – 4 Dec`, or `no dates`. */
function datesInWords(start: string | null, finish: string | null): string {
  if (start === null || finish === null) {
    return "no dates";
  }
  return `${dayWords(start)} – ${dayWords(finish)}`;
}

/** The working days a sprint has used and has left, in words: "6 working days left", "Finished 4 Dec", "Starts 7 Dec,
 * 10 working days"; nothing for a sprint with no dates, whose heading already says so. */
function daysWords(sprint: SprintOutput): string {
  if (sprint.start === null) {
    return "";
  }
  if (sprint.bucket === "past") {
    return `Finished ${dayWords(sprint.finish ?? sprint.start)}`;
  }
  if (sprint.bucket === "future") {
    return `Starts ${dayWords(sprint.start)}, ${String(sprint.workingDays)} working days`;
  }
  return sprint.daysLeft === 1
    ? "Last working day"
    : `${String(sprint.daysLeft)} working days left`;
}

/** The burn-up's dashed ideal: from nothing on the first day to the scope it holds now on the last. */
function idealLine(
  sprint: SprintOutput,
):
  | { readonly from: { date: string; value: number }; readonly to: { date: string; value: number } }
  | undefined {
  const last = sprint.burnup.at(-1);
  if (sprint.start === null || sprint.finish === null || last === undefined) {
    return undefined;
  }
  return {
    from: { date: dayText(sprint.start), value: 0 },
    to: { date: dayText(sprint.finish), value: last.scope },
  };
}

/** The day the burn-up's "Today" marker stands on: today, while the sprint runs. */
function todayMark(sprint: SprintOutput, today: Temporal.PlainDate): string | undefined {
  return sprint.bucket === "current" ? today.toString() : undefined;
}

/** Each sprint the picker lists, with its dates from the snapshot's iterations. */
function pickerSprints(
  sprint: SprintOutput,
  iterations: readonly IterationOutput[],
): readonly {
  readonly path: string;
  readonly name: string;
  readonly dates: string;
  readonly current: boolean;
}[] {
  const byPath = new Map(iterations.map((iteration) => [iteration.path, iteration]));
  return sprint.sprints.map((entry) => {
    const iteration = byPath.get(entry.path);
    return {
      current: iteration?.bucket === "current",
      dates: datesInWords(iteration?.start ?? null, iteration?.finish ?? null),
      name: entry.name,
      path: entry.path,
    };
  });
}

/** Whether an iteration is a sprint with dates, as a sprint's link and hover card name one: not the backlog, and not a
 * path the tree does not hold. */
function isSprint(iteration: IterationOutput | undefined): boolean {
  return iteration !== undefined && iteration.bucket !== null && iteration.bucket !== "backlog";
}

const httpOk = 200;

const notFound = 404;

/** The sprint named, or the current one; `null` when the server has none, which is an answer and not an error. */
async function sprintOrNone(path: string | undefined): Promise<SprintOutput | null> {
  try {
    const response = await getSprint(path === undefined ? {} : { path });
    return response.status === httpOk ? response.data : null;
  } catch (error) {
    if (isApiError(error) && error.status === notFound) {
      return null;
    }
    throw error;
  }
}

/** The sprint, and whether the answer has come: a 404 for no current sprint leaves `sprint` undefined with `done`
 * true, so the page can say there is none rather than wait. */
function useSprintAnswer(
  path: string | undefined,
  seq: number | undefined,
  enabled = true,
): { readonly sprint: SprintOutput | undefined; readonly done: boolean } {
  const answer = useSeqQuery(["sprint", path], seq, async () => sprintOrNone(path), {
    enabled,
    retry: false,
    sameAs: (previous) => previous !== null && previous.path === path,
  });
  return {
    done: answer.data !== undefined || answer.isError,
    sprint: answer.data ?? undefined,
  };
}

function sprintListOf(raw: unknown): SprintList | undefined {
  return sprintLists.find((list) => list === raw);
}

export {
  datesInWords,
  dayWords,
  daysWords,
  doneShare,
  holdsFinished,
  idealLine,
  idsFor,
  idsOf,
  idsQuery,
  isSprint,
  nobody,
  personKey,
  pickerSprints,
  sprintListLabels,
  sprintListOf,
  sprintQuery,
  stateLists,
  todayMark,
  useSprintAnswer,
  type SprintList,
  type StateList,
};
