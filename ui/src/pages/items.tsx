/* Items: any list, board or matrix of work items. One toolbar holds the saved views, the query box (which completes
 * the grammar the server reads), the Filter button (each field's values with their counts), the layout and its
 * choices, the summary strip and Display; the filter's chips and the count sit under it. The layout is a list grouped
 * by any field, a board by workflow stage or by a field a move can set, with an optional lane per group, or a matrix
 * of counts by two fields; the panel beside them shows the chosen item. All of it is in the address, so a view is a
 * link and Back undoes a change. The keys are the TUI's: j and k move, / searches, Space opens the panel and Enter the
 * item's page, x selects, o opens it in Azure DevOps and r pulls now. */

import { ErrorAlert, Page, Skeleton } from "@basis/ui";
import { getRouteApi } from "@tanstack/react-router";
import { Suspense, lazy, useRef } from "react";
import type { ReactElement } from "react";

import type { QueryResultOutput, RowOutput } from "#api/client.ts";
import { defaultSort, sortRows } from "#board/display.ts";
import type { Sort } from "#board/display.ts";
import { filterContext } from "#board/items-filter.ts";
import { useItemActions } from "#board/item-actions.ts";
import { useMatches } from "#board/matches.ts";
import { grouped, isOpen } from "#board/rows.ts";
import { itemsView } from "#board/search.ts";
import type { ItemsView } from "#board/search.ts";
import { useBoard } from "#board/store.ts";
import { useViews } from "#board/views.ts";
import { FilterChips } from "#components/filter-chips.tsx";
import { BulkBar } from "#components/items/bulk-bar.tsx";
import { queryChange, useGo } from "#components/items/go.ts";
import { ItemsLayout } from "#components/items/layout.tsx";
import {
  targetsOf,
  useItemKeys,
  useItemNavigation,
  useSelection,
} from "#components/items/page-hooks.ts";
import { ItemPanel } from "#components/item-panel.tsx";
import { ItemsToolbar } from "#components/items-toolbar.tsx";

const SummaryStrip = lazy(async () => {
  const loaded = await import("#components/items/summary-strip.tsx");
  return { default: loaded.SummaryStrip };
});

const route = getRouteApi("/items");

const dayMs = 86_400_000;

/** Whether a row is open, or finished within the last few days, which a board's Done column shows. */
function recentOrOpen(row: RowOutput, days: number): boolean {
  if (isOpen(row)) {
    return true;
  }
  return row.category === "Completed" && Date.now() - Date.parse(row.changedAt) < days * dayMs;
}

/** The rows the query matched, in the sort chosen; with none, in the server's order when it ranked them and newest
 * change first when not. */
function matchedRows(
  result: QueryResultOutput | undefined,
  byId: ReadonlyMap<number, RowOutput>,
  sort: Sort | undefined,
): readonly RowOutput[] {
  const rows = (result?.ids ?? []).flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
  if (sort === undefined && result?.ranked === true) {
    return rows;
  }
  return sortRows(rows, sort ?? defaultSort);
}

/** The rows in the order the page shows them, which the keys and the panel's arrows follow: group by group in a list,
 * as matched elsewhere. */
function shownOrder(rows: readonly RowOutput[], view: ItemsView): readonly RowOutput[] {
  if (view.layout !== "list" || view.group === "none") {
    return rows;
  }
  const seen = new Set<number>();
  return grouped(rows, view.group)
    .flatMap((group) => group.rows)
    .filter((row) => {
      const first = !seen.has(row.id);
      seen.add(row.id);
      return first;
    });
}

/** What the page shows: its view from the address, the board's rows, and those the query matched. */
function useItems(): {
  readonly view: ItemsView;
  readonly board: ReturnType<typeof useBoard>;
  readonly matches: ReturnType<typeof useMatches>;
  readonly rows: readonly RowOutput[];
  readonly shownRows: readonly RowOutput[];
} {
  const view = itemsView(route.useSearch());
  const board = useBoard();
  // A board keeps a Done column, so it asks for finished work too and shows what finished recently.
  const onBoard = view.layout === "board" && !view.finished;
  const matches = useMatches(
    view.query,
    view.finished || onBoard,
    board.snapshot?.seq,
    view.highlights.map((rule) => rule.query),
  );
  const matched = matchedRows(matches.result, board.byId, view.sort);
  const rows = onBoard ? matched.filter((row) => recentOrOpen(row, view.done)) : matched;
  return { board, matches, rows, shownRows: shownOrder(rows, view), view };
}

function ItemsPage(): ReactElement {
  const { view, board, matches, rows, shownRows } = useItems();
  const go = useGo();
  const input = useRef<HTMLInputElement>(null);
  useItemKeys(shownRows, view.sel, input);
  const { selection, toggle, clear } = useSelection(view.sel, rows);
  const actions = useItemActions(board.snapshot, targetsOf(selection, view.sel, board.byId));
  const views = useViews(board.snapshot?.seq);
  const { choose, close } = useItemNavigation();
  const chips = matches.result?.chips ?? [];
  return (
    <Page title="Items" layout="fill">
      <ItemsToolbar
        view={view}
        views={views}
        facets={matches.result?.facets ?? []}
        chips={chips}
        rows={rows}
        context={filterContext(board.snapshot)}
        inputRef={input}
      />
      <FilterChips
        chips={chips}
        onRemove={(without) => {
          go(queryChange(without));
        }}
        shown={rows.length}
        hidden={matches.result?.hiddenFinished ?? 0}
        unknown={matches.result?.unknown ?? []}
        finished={view.finished}
        onFinished={(shown) => {
          go({ finished: shown ? true : undefined });
        }}
      />
      {selection.size > 0 ? (
        <BulkBar count={selection.size} onEdit={actions.handleEditField} onClear={clear} />
      ) : null}
      {actions.dialog}
      <ErrorAlert error={board.error ?? matches.error} />
      {view.summary && board.snapshot !== undefined && rows.length > 0 ? (
        <Suspense fallback={<Skeleton className="h-32 w-full" />}>
          <SummaryStrip
            rows={rows}
            filter={{ chips, query: view.query }}
            snapshot={board.snapshot}
          />
        </Suspense>
      ) : null}
      {board.snapshot === undefined ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          <ItemsLayout
            view={view}
            rows={rows}
            board={board}
            matches={matches}
            actions={actions}
            selection={selection}
            toggle={toggle}
          />
          {view.sel === undefined ? null : (
            <ItemPanel
              id={view.sel}
              row={board.byId.get(view.sel)}
              actions={actions}
              order={shownRows.map((row) => row.id)}
              onChoose={choose}
              onClose={close}
            />
          )}
        </div>
      )}
    </Page>
  );
}

export { ItemsPage };
