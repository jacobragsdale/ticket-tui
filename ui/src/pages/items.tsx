/* Items: any list or board of work items. The query box takes the TUI's grammar, which the server reads; the area
 * switch narrows every row to one area; the layout is a list grouped by any field or a board by workflow column with
 * an optional lane per group; and the panel beside them shows the chosen item. All of it is in the address, so a
 * view is a link. The keys are the TUI's: j and k move, / searches, Space opens the panel and Enter the item's page,
 * o opens it in Azure DevOps and r pulls now. */

import { ErrorAlert, Input, Page, Skeleton, useShortcut } from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useRef } from "react";
import type { ReactElement } from "react";

import { useSyncNow } from "#api/client.ts";
import type { QueryResultOutput, RowOutput } from "#api/client.ts";
import { useMatches } from "#board/matches.ts";
import { byRecency } from "#board/rows.ts";
import { itemsView } from "#board/search.ts";
import { useBoard } from "#board/store.ts";
import { Detail } from "#components/detail.tsx";
import { ItemBoard } from "#components/item-board.tsx";
import { ItemsToolbar } from "#components/items-toolbar.tsx";
import { RowList } from "#components/row-list.tsx";

const route = getRouteApi("/items");

/** The query the server is asked: what was typed, narrowed to the chosen area. */
function effectiveQuery(query: string, area: string): string {
  return area === "" ? query : `${query} area:"${area.replaceAll('"', String.raw`\"`)}"`;
}

/** The rows the query matched, in the server's order when it ranked them and newest change first when not. */
function matchedRows(
  result: QueryResultOutput | undefined,
  byId: ReadonlyMap<number, RowOutput>,
): readonly RowOutput[] {
  const rows = (result?.ids ?? []).flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
  return result?.ranked === true ? rows : byRecency(rows);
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
} {
  const view = itemsView(route.useSearch());
  const board = useBoard();
  const matches = useMatches(
    effectiveQuery(view.query, view.area),
    view.finished,
    board.snapshot?.seq,
  );
  return { board, matches, rows: matchedRows(matches.result, board.byId), view };
}

/** Choosing an item puts it in the panel; opening it goes to its page. */
function useItemNavigation(): {
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
} {
  const navigate = useNavigate({ from: "/items" });
  return {
    choose: (id) => {
      navigate({ replace: true, search: (before) => ({ ...before, sel: id }) }).catch(reportError);
    },
    open: (id) => {
      navigate({ params: { id: String(id) }, to: "/items/$id" }).catch(reportError);
    },
  };
}

function ItemsPage(): ReactElement {
  const { view, board, matches, rows } = useItems();
  const navigate = useNavigate({ from: "/items" });
  const input = useRef<HTMLInputElement>(null);
  useItemKeys(rows, view.sel, input);
  const layout = { ...useItemNavigation(), grouping: view.group, rows, selected: view.sel };
  return (
    <Page
      title="Items"
      layout="fill"
      actions={
        board.snapshot === undefined ? null : <ItemsToolbar snapshot={board.snapshot} view={view} />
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
      <p className="text-xs text-muted-foreground">{summary(rows.length, matches.result)}</p>
      <ErrorAlert error={board.error ?? matches.error} />
      {board.snapshot === undefined ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <div className="flex min-h-0 flex-1 gap-3">
          {view.layout === "board" ? <ItemBoard {...layout} /> : <RowList {...layout} />}
          {view.sel === undefined ? null : (
            <aside
              aria-label="Item"
              className="w-96 shrink-0 overflow-auto border-l border-border pl-3"
            >
              <Detail id={view.sel} row={board.byId.get(view.sel)} />
            </aside>
          )}
        </div>
      )}
    </Page>
  );
}

export { ItemsPage };
