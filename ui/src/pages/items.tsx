/* Items: any list or board of work items. The query box takes the TUI's grammar, which the server reads; the area
 * switch narrows every row to one area; the layout is a list grouped by any field or a board by workflow column with
 * an optional lane per group; and the panel beside them shows the chosen item. All of it is in the address, so a
 * view is a link. The keys are the TUI's: j and k move, / searches, Space opens the panel and Enter the item's page,
 * o opens it in Azure DevOps and r pulls now. */

import { ErrorAlert, Input, Page, Skeleton, useShortcut } from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { ReactElement } from "react";

import { useSyncNow } from "#api/client.ts";
import type { QueryResultOutput, RowOutput } from "#api/client.ts";
import { useMatches } from "#board/matches.ts";
import { defaultSort, sortRows } from "#board/display.ts";
import type { Sort } from "#board/display.ts";
import { grouped } from "#board/rows.ts";
import { itemsView } from "#board/search.ts";
import { useBoard } from "#board/store.ts";
import { useViews } from "#board/views.ts";
import { useItemActions } from "#board/item-actions.ts";
import { ItemBoard } from "#components/item-board.tsx";
import { FilterChips } from "#components/filter-chips.tsx";
import { ItemsToolbar } from "#components/items-toolbar.tsx";
import { ItemPanel } from "#components/item-panel.tsx";
import { ItemsTable } from "#components/items-table.tsx";

const route = getRouteApi("/items");

/** The query the server is asked: what was typed, narrowed to the chosen area. */
function effectiveQuery(query: string, area: string): string {
  return area === "" ? query : `${query} area:"${area.replaceAll('"', String.raw`\"`)}"`;
}

const dayMs = 86_400_000;

/** Whether a row is open, or finished within the last few days, which a board's Done column shows. */
function recentOrOpen(row: RowOutput, days: number): boolean {
  if (row.category !== "Completed" && row.category !== "Removed") {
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

function summary(shown: number, result: QueryResultOutput | undefined): string {
  const hidden = result?.hiddenFinished ?? 0;
  const unknown = result?.unknown ?? [];
  return [
    `${String(shown)} shown`,
    hidden > 0 ? `${String(hidden)} finished hidden` : "",
    unknown.length > 0 ? `searched as text: ${unknown.join(", ")}` : "",
  ]
    .filter((part) => part !== "")
    .join(" · ");
}

function useItemKeys(
  rows: readonly RowOutput[],
  selected: number | undefined,
  input: { readonly current: HTMLInputElement | null },
): void {
  const navigate = useNavigate({ from: "/items" });
  const sync = useSyncNow();
  const step = (by: number): void => {
    const at = rows.findIndex((row) => row.id === selected);
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + by))];
    if (next !== undefined) {
      navigate({ replace: true, search: (before) => ({ ...before, sel: next.id }) }).catch(
        reportError,
      );
    }
  };
  useShortcut("j", "Next item", () => {
    step(1);
  });
  useShortcut("k", "Previous item", () => {
    step(-1);
  });
  useShortcut("/", "Search", () => {
    input.current?.focus();
  });
  useShortcut("Escape", "Close the panel", () => {
    navigate({ search: (before) => ({ ...before, sel: undefined }) }).catch(reportError);
  });
  useShortcut("o", "Open in Azure DevOps", () => {
    const row = rows.find((entry) => entry.id === selected);
    if (row !== undefined) {
      window.open(row.url, "_blank", "noreferrer");
    }
  });
  useShortcut("r", "Sync now", () => {
    sync.mutate();
  });
}

/** What the page shows: its view from the address, the board's rows, and those the query matched. */
function useItems(): {
  readonly view: ReturnType<typeof itemsView>;
  readonly board: ReturnType<typeof useBoard>;
  readonly matches: ReturnType<typeof useMatches>;
  readonly rows: readonly RowOutput[];
  /** The rows in the order the list shows them, group by group, which the keys and the panel's arrows follow. */
  readonly shownRows: readonly RowOutput[];
} {
  const view = itemsView(route.useSearch());
  const board = useBoard();
  // A board keeps a Done column, so it asks for finished work too and shows what finished recently.
  const onBoard = view.layout === "board" && !view.finished;
  const matches = useMatches(
    effectiveQuery(view.query, view.area),
    view.finished || onBoard,
    board.snapshot?.seq,
    view.highlights.map((rule) => rule.query),
  );
  const matched = matchedRows(matches.result, board.byId, view.sort);
  const rows = onBoard ? matched.filter((row) => recentOrOpen(row, view.done)) : matched;
  return {
    board,
    matches,
    rows,
    shownRows:
      view.group === "none" ? rows : grouped(rows, view.group).flatMap((group) => group.rows),
    view,
  };
}

/** Choosing an item puts it in the panel; opening it goes to its page. */
function useItemNavigation(): {
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
  readonly close: () => void;
} {
  const navigate = useNavigate({ from: "/items" });
  return {
    close: () => {
      navigate({ search: (before) => ({ ...before, sel: undefined }) }).catch(reportError);
    },
    choose: (id) => {
      navigate({ replace: true, search: (before) => ({ ...before, sel: id }) }).catch(reportError);
    },
    open: (id) => {
      navigate({ params: { id: String(id) }, to: "/items/$id" }).catch(reportError);
    },
  };
}

/** The work items an action acts on: the selection, or the chosen item when nothing is selected. */
function targetsOf(
  selection: ReadonlySet<number>,
  chosen: number | undefined,
  byId: ReadonlyMap<number, RowOutput>,
): readonly RowOutput[] {
  const chosenOnly = chosen === undefined ? [] : [chosen];
  const ids = selection.size > 0 ? [...selection] : chosenOnly;
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
}

/** The selection `x` builds, for an action on many items at once. */
function useSelection(chosen: number | undefined): {
  readonly selection: ReadonlySet<number>;
  readonly toggle: (id: number) => void;
} {
  const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
  const toggle = (id: number): void => {
    setSelection((before) => {
      const next = new Set(before);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };
  useShortcut("x", "Select the item", () => {
    if (chosen !== undefined) {
      toggle(chosen);
    }
  });
  useShortcut("mod+a", "Clear the selection", () => {
    setSelection(new Set());
  });
  return { selection, toggle };
}

function ItemsPage(): ReactElement {
  const { view, board, matches, rows, shownRows } = useItems();
  const navigate = useNavigate({ from: "/items" });
  const input = useRef<HTMLInputElement>(null);
  useItemKeys(shownRows, view.sel, input);
  const { selection, toggle } = useSelection(view.sel);
  const actions = useItemActions(board.snapshot, targetsOf(selection, view.sel, board.byId));
  const views = useViews(board.snapshot?.seq);
  const { choose, open, close } = useItemNavigation();
  return (
    <Page
      title="Items"
      layout="fill"
      actions={
        board.snapshot === undefined ? null : (
          <ItemsToolbar snapshot={board.snapshot} view={view} views={views} />
        )
      }
    >
      <Input
        ref={input}
        aria-label="Query"
        placeholder="state:@open assignee:@me words…"
        value={view.query}
        onChange={(event) => {
          navigate({
            replace: true,
            search: (before) => ({ ...before, query: event.target.value }),
          }).catch(reportError);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.currentTarget.blur();
          }
        }}
      />
      <FilterChips
        chips={matches.result?.chips ?? []}
        onRemove={(without) => {
          navigate({ replace: true, search: (before) => ({ ...before, query: without }) }).catch(
            reportError,
          );
        }}
      />
      {actions.dialog}
      <p className="text-xs text-muted-foreground">
        {summary(rows.length, matches.result)}
        {selection.size > 0 ? ` · ${String(selection.size)} selected (x toggles, ⌃A clears)` : ""}
      </p>
      <ErrorAlert error={board.error ?? matches.error} />
      {board.snapshot === undefined ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          {view.layout === "board" ? (
            <ItemBoard
              snapshot={board.snapshot}
              edit={actions.edit}
              rows={rows}
              grouping={view.group}
              selected={view.sel}
              choose={choose}
              open={open}
            />
          ) : (
            <ItemsTable
              view={view}
              rows={rows}
              tones={{ highlighted: matches.result?.highlighted, rules: view.highlights }}
              selection={selection}
              toggle={toggle}
              choose={choose}
              open={open}
            />
          )}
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
