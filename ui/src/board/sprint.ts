/* One sprint as the server reads it, asked again whenever the rows change: scope, states, each person against
 * capacity, and the lists behind every figure. */

import { useQuery } from "@tanstack/react-query";

import { getSprint } from "#api/client.ts";
import type { SprintOutput } from "#api/client.ts";

/** The lists a figure on the Sprint page opens. */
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
] as const;

type SprintList = (typeof sprintLists)[number];

const sprintListLabels: Readonly<Record<SprintList, string>> = {
  added: "Added after start",
  carried: "Carried over",
  carriedTwice: "Carried 2+",
  doing: "Doing",
  done: "Done",
  leftovers: "Leftovers from earlier sprints",
  noActivity: "In the sprint, no activity",
  planned: "Planned",
  removed: "Removed",
  review: "In review",
  todo: "To do",
};

function idsOf(sprint: SprintOutput, list: SprintList): readonly number[] {
  const lists: Readonly<Record<SprintList, readonly number[]>> = {
    ...sprint.scope,
    ...sprint.states,
    leftovers: sprint.leftovers,
    noActivity: sprint.noActivity,
  };
  return lists[list];
}

const httpOk = 200;

function useSprint(path: string | undefined, seq: number | undefined): SprintOutput | undefined {
  const answer = useQuery({
    enabled: seq !== undefined,
    queryFn: async () => {
      const response = await getSprint(path === undefined ? {} : { path });
      return response.status === httpOk ? response.data : undefined;
    },
    queryKey: ["sprint", path, seq],
    staleTime: Number.POSITIVE_INFINITY,
  });
  return answer.data;
}

function sprintListOf(raw: unknown): SprintList | undefined {
  return sprintLists.find((list) => list === raw);
}

export { idsOf, sprintListLabels, sprintListOf, useSprint, type SprintList };
