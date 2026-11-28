/* Sprint: the picture of one sprint, the current one unless the address names another, with a picker and arrows to the
 * rest. The head gives its dates, the working days gone and left, and "Trailing by N" when behind an even pace, with
 * links to the same sprint as a board, a list and on Team. The burn-up draws scope and done by working day against
 * the ideal; State and Scope split its work into bars whose every segment opens its list below; each person's row
 * has their counts (each opening that list narrowed to them), a bar of the same, and Remaining Work against capacity.
 * Below, tabs over one table: the work with no activity, the leftovers of earlier sprints, and the figure opened.
 * Choosing a row opens it in the peek panel; `j` and `k` move through the list, `[` and `]` between sprints. */

import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Page,
  Skeleton,
} from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { IterationOutput, SprintOutput } from "#api/client.ts";
import { useItemActions } from "#board/item-actions.ts";
import { idsFor, useSprintAnswer } from "#board/sprint.ts";
import { useOwnSort, useStepKeys } from "#board/walk.ts";
import { useBoard } from "#board/store.ts";
import { ItemPanel } from "#components/item-panel.tsx";
import { SprintLink } from "#components/links.tsx";
import { SprintCharts } from "#components/sprint-charts.tsx";
import { SprintHeader } from "#components/sprint-header.tsx";
import { SprintLists } from "#components/sprint-lists.tsx";
import { SprintPeople } from "#components/sprint-people.tsx";

const route = getRouteApi("/sprint");

/** How many other sprints an empty page offers. */
const offered = 6;

const sectionLabel = "text-xs font-medium tracking-wide text-muted-foreground uppercase";

/** No sprint runs today: say so, and offer the sprints the board knows, the latest first. */
function NoSprint({
  iterations,
}: {
  readonly iterations: readonly IterationOutput[];
}): ReactElement {
  const sprints = iterations
    .filter((iteration) => iteration.bucket === "past" || iteration.bucket === "future")
    .toSorted((left, right) => (right.start ?? "").localeCompare(left.start ?? ""))
    .slice(0, offered);
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>No current sprint</EmptyTitle>
        <EmptyDescription>
          The team has no sprint running today, or the address names one the board does not know.
        </EmptyDescription>
      </EmptyHeader>
      {sprints.length === 0 ? null : (
        <EmptyContent>
          <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm">
            {sprints.map((iteration) => (
              <li key={iteration.path}>
                <SprintLink path={iteration.path} />
              </li>
            ))}
          </ul>
        </EmptyContent>
      )}
    </Empty>
  );
}

/** Choosing a row of the open list, by click or by `j` and `k`: the address's `sel`, replaced, not pushed. */
function useChoice(ids: readonly number[], sel: number | undefined): (id: number) => void {
  const navigate = useNavigate({ from: "/sprint" });
  const choose = (id: number): void => {
    navigate({ replace: true, search: (before) => ({ ...before, sel: id }) }).catch(reportError);
  };
  useStepKeys(ids, sel, choose);
  return choose;
}

function SprintBody({ sprint }: { readonly sprint: SprintOutput }): ReactElement {
  const search = route.useSearch();
  const navigate = useNavigate({ from: "/sprint" });
  const board = useBoard();
  const list = search.list ?? "noActivity";
  const tableSort = useOwnSort();
  // The open list's rows as its table shows them, which `j`, `k` and the panel walk.
  const order = tableSort
    .sorted(
      idsFor(sprint, list, search.person, board.byId).flatMap((id) => board.byId.get(id) ?? []),
    )
    .map((row) => row.id);
  const chosen = search.sel === undefined ? undefined : board.byId.get(search.sel);
  const actions = useItemActions(board.snapshot, chosen === undefined ? [] : [chosen]);
  const choose = useChoice(order, search.sel);
  return (
    <div className="flex min-h-0 flex-1 gap-3">
      {actions.dialog}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-auto pb-4">
        <SprintHeader sprint={sprint} iterations={board.snapshot?.iterations ?? []} />
        <SprintCharts sprint={sprint} />
        <section aria-labelledby="sprint-people" className="flex min-w-0 flex-col gap-1">
          <h2 id="sprint-people" className={sectionLabel}>
            By person
          </h2>
          <SprintPeople sprint={sprint} />
        </section>
        <SprintLists
          sprint={sprint}
          list={list}
          person={search.person}
          byId={board.byId}
          selected={search.sel}
          onChoose={choose}
          tableSort={tableSort}
        />
      </div>
      {search.sel === undefined ? null : (
        <ItemPanel
          id={search.sel}
          row={chosen}
          actions={actions}
          order={order}
          onChoose={choose}
          onClose={() => {
            // Closing the panel is a step of its own, as on every page: Back opens it again.
            navigate({ search: (before) => ({ ...before, sel: undefined }) }).catch(reportError);
          }}
        />
      )}
    </div>
  );
}

function SprintPage(): ReactElement {
  const search = route.useSearch();
  const board = useBoard();
  const { sprint, done } = useSprintAnswer(search.path, board.snapshot?.seq);
  return (
    <Page title="Sprint" layout="fill">
      {sprint === undefined ? null : <SprintBody sprint={sprint} />}
      {sprint === undefined && done ? (
        <NoSprint iterations={board.snapshot?.iterations ?? []} />
      ) : null}
      {sprint === undefined && !done ? <Skeleton className="h-40 w-full" /> : null}
    </Page>
  );
}

export { SprintPage };
