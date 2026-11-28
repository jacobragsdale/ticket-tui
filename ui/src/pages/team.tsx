/* Team: one row per person, the developers and me, the whole team on one screen. Above the board, the team's figures
 * as tiles, each opening its rows. The columns are workflow stages, the same in every area: To do, Doing, In review
 * (in progress with a pull request open), and Done in the last three days. Blocked work stays in Doing, in an on-hold
 * strip at its foot. Each row's header is the person at a glance: work in progress against the soft limit and today's
 * hours as meters, then what has gone quiet, what is blocked and what is on the Attention list, each a link. A person
 * with nothing in progress is shown, not hidden. Dragging a card across columns changes its state, across rows its
 * assignee. On a phone's width each person's board stacks under their header, which stays in view as it scrolls
 * sideways. The team's charts are on Insights; an old `?insights=true` link goes there. */

import { Page } from "@basis/ui";
import { Navigate, getRouteApi, useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import type { ReactElement } from "react";

import type { HoursOutput, SnapshotOutput } from "#api/client.ts";
import { linesOf } from "#board/attention.ts";
import { useHours } from "#board/hours.ts";
import { useItemActions } from "#board/item-actions.ts";
import type { ItemActions } from "#board/item-actions.ts";
import { useAttention } from "#board/queues.ts";
import type { TeamSearch } from "#board/page-search.ts";
import { useBoard } from "#board/store.ts";
import { hoursToday, laneFigures, sprintOf, teamCards, teamSummary } from "#board/team-board.ts";
import { TeamBoard } from "#components/team-board.tsx";
import { TeamSummary } from "#components/team-summary.tsx";
import { TeamToolbar } from "#components/team-toolbar.tsx";

const route = getRouteApi("/team");

/** Each person's open Attention entries: how many, and the first line's key, which opens it on Attention. */
function useAttentionByPerson(
  seq: number | undefined,
): ReadonlyMap<string, { readonly count: number; readonly first: string | undefined }> {
  const attention = useAttention(seq);
  return useMemo(() => {
    const open = (attention?.entries ?? []).filter((entry) => entry.status === "open");
    const people = new Map<string, typeof open>();
    for (const entry of open) {
      people.set(entry.person, [...(people.get(entry.person) ?? []), entry]);
    }
    return new Map(
      [...people].map(([person, entries]) => [
        person,
        // One per line, as Attention lists them, not one per reason.
        { count: linesOf(entries).length, first: linesOf(entries)[0]?.key },
      ]),
    );
  }, [attention]);
}

/** The page's state: the address's choices, the rows, the chosen card and what acts on it, today's hours and the
 * Attention list by person. */
function useTeam(): {
  readonly search: TeamSearch;
  readonly snapshot: SnapshotOutput | undefined;
  readonly actions: ItemActions;
  readonly hours: HoursOutput | undefined;
  readonly attention: ReturnType<typeof useAttentionByPerson>;
} {
  const search: TeamSearch = route.useSearch();
  const board = useBoard();
  const chosen = search.sel === undefined ? undefined : board.byId.get(search.sel);
  const actions = useItemActions(board.snapshot, chosen === undefined ? [] : [chosen]);
  const seq = board.snapshot?.seq;
  return {
    actions,
    attention: useAttentionByPerson(seq),
    hours: useHours("team", "week", seq),
    search,
    snapshot: board.snapshot,
  };
}

function TeamPage(): ReactElement {
  const { search, snapshot, actions, hours, attention } = useTeam();
  const navigate = useNavigate({ from: "/team" });
  if (search.insights === true) {
    return <Navigate to="/insights" replace />;
  }
  if (snapshot === undefined) {
    return <Page title="Team">{null}</Page>;
  }
  const cards = teamCards(
    snapshot,
    sprintOf(snapshot, search.sprint ?? ""),
    search.hideDone ?? false,
  );
  return (
    <Page title="Team" layout="fill">
      {actions.dialog}
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <TeamToolbar snapshot={snapshot} search={search} />
        <TeamSummary summary={teamSummary(snapshot)} />
        <TeamBoard
          snapshot={snapshot}
          cards={cards}
          people={snapshot.roster.filter(
            (name) => !(search.hideEmpty ?? false) || cards.some((card) => card.lane === name),
          )}
          lane={(name) => ({
            attention: attention.get(name) ?? { count: 0, first: undefined },
            figures: laneFigures(snapshot.rows, name),
            hours: hoursToday(hours, name),
            limit: snapshot.settings.wipLimit,
            name,
          })}
          density={search.density ?? "comfortable"}
          selected={search.sel}
          actions={actions}
          choose={(row) => {
            navigate({ replace: true, search: (before) => ({ ...before, sel: row.id }) }).catch(
              reportError,
            );
          }}
          open={(row) => {
            navigate({ params: { id: String(row.id) }, to: "/items/$id" }).catch(reportError);
          }}
        />
      </div>
    </Page>
  );
}

export { TeamPage };
