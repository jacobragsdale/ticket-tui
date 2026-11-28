/* What the jump dialog lists for a search, group by group: work items (or, for an empty box, the ones opened lately),
 * people, sprints, views and pages. Lowering the titles is done once per snapshot, so a keystroke is one pass over the
 * rows. */

import { useRouteEntries } from "@basis/ui";
import type { RouteEntry } from "@basis/ui";
import { useMemo } from "react";

import type { IterationOutput, RowOutput, ViewOutput } from "#api/client.ts";
import { inProgressByPerson } from "#board/badges.ts";
import { holds, matchItems, searchable, sprintsInOrder } from "#board/jump.ts";
import { useRecent } from "#board/recent.ts";
import { builtInViews } from "#board/rows.ts";
import { useBoard } from "#board/store.ts";
import { useViews } from "#board/views.ts";

/** How many people, sprints and views a search lists. */
const groupLimit = 6;
/** How many recent items the empty box lists. */
const recentLimit = 6;

interface JumpView {
  readonly name: string;
  readonly query: string;
  /** The saved view, or none for a built-in one. */
  readonly saved: ViewOutput | undefined;
}

interface JumpResults {
  readonly empty: boolean;
  readonly items: readonly RowOutput[];
  readonly people: readonly string[];
  readonly sprints: readonly IterationOutput[];
  readonly views: readonly JumpView[];
  readonly pages: readonly RouteEntry[];
  /** Each person's work in progress, and the limit past which it is too much. */
  readonly doing: ReadonlyMap<string, number>;
  readonly wipLimit: number;
}

/** The people to search: the team's roster first, me at its head, then anyone else work is assigned to. */
function peopleOf(
  me: string | null,
  roster: readonly string[],
  people: readonly string[],
): readonly string[] {
  const team =
    me !== null && roster.includes(me) ? [me, ...roster.filter((name) => name !== me)] : roster;
  return [...team, ...people.filter((name) => !team.includes(name))];
}

/** The first few of `list` that hold every word of `query`, by `text`; none for an empty query. */
function firstMatches<Entry>(
  list: readonly Entry[],
  query: string,
  text: (entry: Entry) => string,
): readonly Entry[] {
  return query.trim() === ""
    ? []
    : list.filter((entry) => holds(text(entry), query)).slice(0, groupLimit);
}

function useJumpResults(query: string): JumpResults {
  const { snapshot, byId } = useBoard();
  const saved = useViews(snapshot?.seq);
  const recent = useRecent();
  const rows = snapshot?.rows;
  const entries = useMemo(() => searchable(rows ?? []), [rows]);
  const doing = useMemo(() => inProgressByPerson(rows ?? []), [rows]);
  const empty = query.trim() === "";
  const views: readonly JumpView[] = [
    ...builtInViews.map((view) => ({ name: view.name, query: view.query, saved: undefined })),
    ...saved.map((view) => ({ name: view.name, query: view.query, saved: view })),
  ];
  return {
    doing,
    empty,
    items: empty
      ? recent.slice(0, recentLimit).flatMap((id) => byId.get(id) ?? [])
      : matchItems(entries, query),
    pages: useRouteEntries().filter((page) => holds(page.title, query)),
    people: firstMatches(
      peopleOf(snapshot?.me ?? null, snapshot?.roster ?? [], snapshot?.people ?? []),
      query,
      (name) => name,
    ),
    sprints: firstMatches(
      sprintsInOrder(snapshot?.iterations ?? []),
      query,
      (sprint) => sprint.path,
    ),
    views: firstMatches(views, query, (view) => view.name),
    wipLimit: snapshot?.settings.wipLimit ?? Number.POSITIVE_INFINITY,
  };
}

export { useJumpResults, type JumpResults, type JumpView };
