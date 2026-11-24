/* The Items page's search parameters: the query, the area, the layout, the grouping, whether finished work shows,
 * and the chosen item. Each is optional, so a link names only what it changes, and one a stale link holds that the
 * page cannot take is dropped rather than failing the page. */

import { groupings } from "#board/rows.ts";
import type { Grouping } from "#board/rows.ts";

interface ItemsSearch {
  readonly query?: string | undefined;
  readonly area?: string | undefined;
  readonly layout?: "list" | "board" | undefined;
  readonly group?: Grouping | undefined;
  readonly finished?: boolean | undefined;
  readonly sel?: number | undefined;
}

/** The search parameters with every default filled in. */
interface ItemsView {
  readonly query: string;
  readonly area: string;
  readonly layout: "list" | "board";
  readonly group: Grouping;
  readonly finished: boolean;
  readonly sel: number | undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function grouping(value: unknown): Grouping | undefined {
  return groupings.find((entry) => entry === value);
}

function selection(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

/** The search parameters a URL holds, as the page takes them: TanStack Router's `validateSearch`. */
function validateItemsSearch(raw: Readonly<Record<string, unknown>>): ItemsSearch {
  return {
    area: text(raw["area"]),
    finished: raw["finished"] === true ? true : undefined,
    group: grouping(raw["group"]),
    layout: raw["layout"] === "board" ? "board" : undefined,
    query: typeof raw["query"] === "string" ? raw["query"] : undefined,
    sel: selection(raw["sel"]),
  };
}

function itemsView(search: ItemsSearch): ItemsView {
  return {
    area: search.area ?? "",
    finished: search.finished ?? false,
    group: search.group ?? "none",
    layout: search.layout ?? "list",
    query: search.query ?? "",
    sel: search.sel,
  };
}

/** Team's search parameters: the sprint (the current one unless named, `all` for every one), two toggles, and the
 * chosen card. */
interface TeamSearch {
  readonly sprint?: string | undefined;
  readonly hideDone?: boolean | undefined;
  readonly hideEmpty?: boolean | undefined;
  readonly sel?: number | undefined;
}

function validateTeamSearch(raw: Readonly<Record<string, unknown>>): TeamSearch {
  return {
    hideDone: raw["hideDone"] === true ? true : undefined,
    hideEmpty: raw["hideEmpty"] === true ? true : undefined,
    sel: selection(raw["sel"]),
    sprint: typeof raw["sprint"] === "string" ? raw["sprint"] : undefined,
  };
}

export {
  itemsView,
  validateItemsSearch,
  validateTeamSearch,
  type ItemsSearch,
  type ItemsView,
  type TeamSearch,
};
