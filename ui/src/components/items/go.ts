/* How Items changes its address: a change of view (the filter, the layout, the grouping) pushes history, so Back undoes
 * it; a moved selection and typing in the query box replace it. A new query clears what belonged to the old one: an old
 * link's area, which the query now holds, and the matrix cell it pointed at. */

import { getRouteApi, useNavigate } from "@tanstack/react-router";

import { withToken } from "#board/items-filter.ts";
import { itemsView } from "#board/search.ts";
import type { ItemsSearch } from "#board/search.ts";
import type { MarkTarget } from "#components/viz/tones.ts";

const route = getRouteApi("/items");

type Go = (change: ItemsSearch, how?: { readonly replace?: boolean }) => void;

function useGo(): Go {
  const navigate = useNavigate({ from: "/items" });
  return (change, how) => {
    navigate({
      replace: how?.replace === true,
      search: (before) => ({ ...before, ...change }),
    }).catch(reportError);
  };
}

/** The change that sets the query, and drops what belonged to the old one. */
function queryChange(query: string): ItemsSearch {
  return { area: undefined, cell: undefined, query };
}

/** A mark's target that opens Items with `query`, every other choice kept: a link, so Back undoes it. */
function useQueryTarget(): (query: string) => MarkTarget {
  const search = route.useSearch();
  return (query) => ({
    link: { search: { ...search, ...queryChange(query), sel: undefined }, to: "/items" as const },
  });
}

/** The address of the list of the page's rows that `tokens` narrow further: the List layout, no cell, no choice. */
function useListOf(): (tokens: string) => ItemsSearch {
  const search = route.useSearch();
  return (tokens) => ({
    ...search,
    ...queryChange(withToken(itemsView(search).query, tokens)),
    layout: undefined,
    sel: undefined,
  });
}

export { queryChange, useGo, useListOf, useQueryTarget, type Go };
