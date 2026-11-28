/* The lists under the Sprint page's figures, as tabs over one table: the sprint's work with no activity, the open
 * leftovers of earlier sprints, and whichever figure was opened, narrowed to a person when their count was the one
 * clicked. Each tab carries its count; "Open in Items" lists the open tab's rows there. */

import { ButtonLink, ExternalLinkIcon, Tabs, TabsList, TabsTrigger } from "@basis/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { RowOutput, SprintOutput } from "#api/client.ts";
import {
  holdsFinished,
  idsFor,
  idsOf,
  idsQuery,
  nobody,
  sprintListLabels,
  sprintListOf,
} from "#board/sprint.ts";
import type { SprintList } from "#board/sprint.ts";
import type { OwnSort } from "#board/walk.ts";
import { RowTable } from "#components/row-table.tsx";

/** The two lists always offered. */
const standing: readonly SprintList[] = ["noActivity", "leftovers"];

function tabLabel(list: SprintList, person: string | undefined): string {
  if (person === undefined) {
    return sprintListLabels[list];
  }
  return `${sprintListLabels[list]} · ${person === nobody ? "Unassigned" : person}`;
}

function SprintLists({
  sprint,
  list,
  person,
  byId,
  selected,
  onChoose,
  tableSort,
}: {
  readonly sprint: SprintOutput;
  readonly list: SprintList;
  readonly person: string | undefined;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly selected: number | undefined;
  readonly onChoose: (id: number) => void;
  /** The table's sort, the page's, so `j` and `k` and the panel walk the rows as shown. */
  readonly tableSort: OwnSort;
}): ReactElement {
  const navigate = useNavigate({ from: "/sprint" });
  const extra = standing.includes(list) && person === undefined ? undefined : list;
  const ids = idsFor(sprint, list, person, byId);
  const rows = tableSort.sorted(ids.flatMap((id) => byId.get(id) ?? []));
  const query = idsQuery(ids);
  const tabs = [
    ...standing.map((entry) => ({
      count: idsOf(sprint, entry).length,
      key: entry,
      label: entry === "noActivity" ? "No activity" : "Leftovers",
      title: sprintListLabels[entry],
    })),
    ...(extra === undefined
      ? []
      : [{ count: ids.length, key: "figure", label: tabLabel(extra, person), title: undefined }]),
  ];
  const value = extra === undefined ? list : "figure";
  return (
    <section aria-label="Lists" className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="max-w-full min-w-0 overflow-x-auto">
          <Tabs
            className="w-max"
            value={value}
            onValueChange={(next) => {
              const chosen = sprintListOf(next);
              if (chosen !== undefined) {
                navigate({
                  search: (before) => ({
                    ...before,
                    list: chosen,
                    person: undefined,
                    sel: undefined,
                  }),
                }).catch(reportError);
              }
            }}
          >
            <TabsList>
              {tabs.map((tab) => (
                <TabsTrigger key={tab.key} value={tab.key} title={tab.title} className="flex-none">
                  {tab.label}{" "}
                  <span className="text-muted-foreground tabular-nums">{tab.count}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
        {query === undefined ? null : (
          <ButtonLink
            variant="ghost"
            size="sm"
            className="ml-auto"
            render={
              <Link
                to="/items"
                search={holdsFinished(list) ? { finished: true, query } : { query }}
              />
            }
          >
            <ExternalLinkIcon data-icon="inline-start" />
            Open in Items
          </ButtonLink>
        )}
      </div>
      <RowTable
        label={tabLabel(list, person)}
        rows={rows}
        sort={tableSort.sort}
        onSortChange={tableSort.handleSortChange}
        selected={selected}
        empty="Nothing in this list."
        onChoose={onChoose}
        onOpen={(id) => {
          navigate({ params: { id: String(id) }, to: "/items/$id" }).catch(reportError);
        }}
      />
    </section>
  );
}

export { SprintLists };
