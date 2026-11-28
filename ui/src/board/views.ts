/* The saved views, shared with the TUI through the server: listed with what each holds now, saved, deleted, and
 * turned into the page's search parameters and back. A view's `web` part is the board's own choices, which the TUI
 * keeps beside its query and sort. */

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { deleteView, listViews, saveView } from "#api/client.ts";
import type { ViewOutput, WebView } from "#api/client.ts";
import { columnsText } from "#board/columns.ts";
import { sortText, sortTextOf } from "#board/display.ts";
import { pivotFieldOf } from "#board/items-pivot.ts";
import { groupings } from "#board/rows.ts";
import { itemsView } from "#board/search.ts";
import type { ItemsSearch, ItemsView } from "#board/search.ts";

function useViews(seq: number | undefined): readonly ViewOutput[] {
  const answer = useQuery({
    enabled: seq !== undefined,
    queryFn: async () => {
      const response = await listViews();
      return response.data;
    },
    queryKey: ["views", seq],
    staleTime: Number.POSITIVE_INFINITY,
  });
  return answer.data ?? [];
}

/** What a page's choices store in a view's `web` part. */
function webOf(view: ItemsView, pinned: boolean): WebView {
  return {
    area: view.area,
    density: view.density,
    doneDays: view.done,
    fields: columnsText(view.columns).split(","),
    group: view.group,
    highlights: [...view.highlights],
    layout: view.layout,
    ...(view.sort === undefined ? {} : { order: sortText(view.sort) }),
    columns: view.across,
    pinned,
    summary: view.summary,
  };
}

/** The search parameters that open a view as it was saved. */
function searchOf(view: ViewOutput): ItemsSearch {
  const { web } = view;
  return {
    area: web?.area,
    density: web?.density === "compact" ? "compact" : undefined,
    done: web?.doneDays,
    fields: web?.fields?.join(","),
    group: groupings.find((entry) => entry === web?.group),
    hl:
      web?.highlights === undefined || web.highlights.length === 0
        ? undefined
        : JSON.stringify(web.highlights),
    columns: pivotFieldOf(web?.columns),
    layout: web?.layout === "board" || web?.layout === "matrix" ? web.layout : undefined,
    order: sortTextOf(web?.order),
    query: view.query,
    summary: web?.summary === true ? true : undefined,
    view: view.name,
  };
}

/** Whether the page shows something other than what the view saved: the unsaved dot. Both are read the same way,
 * through the page's own reading of its search parameters, so a default and a value left out compare equal. */
function differs(saved: ViewOutput | undefined, view: ItemsView): boolean {
  if (saved === undefined) {
    return false;
  }
  const as = itemsView(searchOf(saved));
  return (
    as.query !== view.query ||
    JSON.stringify(webOf(as, false)) !== JSON.stringify(webOf(view, false))
  );
}

/** Saving and deleting, each followed by the list asked again. */
function useViewWrites(): {
  readonly save: (name: string, query: string, web: WebView) => Promise<void>;
  readonly remove: (name: string) => Promise<void>;
} {
  const client = useQueryClient();
  const refresh = async (): Promise<void> => client.invalidateQueries({ queryKey: ["views"] });
  return {
    remove: async (name) => {
      await deleteView(name);
      await refresh();
    },
    save: async (name, query, web) => {
      await saveView(name, { query, web });
      await refresh();
    },
  };
}

export { differs, searchOf, useViewWrites, useViews, webOf };
