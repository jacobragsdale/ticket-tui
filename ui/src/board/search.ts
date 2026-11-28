/* The Items page's search parameters: the query, the area, the layout, the grouping, whether finished work shows,
 * and the chosen item. Each is optional, so a link names only what it changes, and one a stale link holds that the
 * page cannot take is dropped rather than failing the page. */

import { sprintListOf } from "#board/sprint.ts";
import type { SprintList } from "#board/sprint.ts";
import type { HighlightOutput } from "#api/client.ts";
import { columnsOf, defaultColumns } from "#board/columns.ts";
import type { ColumnId } from "#board/columns.ts";
import { highlightsOf, sortOf, sortTextOf } from "#board/display.ts";
import type { Sort } from "#board/display.ts";
import { groupings } from "#board/rows.ts";
import type { Grouping } from "#board/rows.ts";

interface ItemsSearch {
  /** The saved view the page was opened on, by name. */
  readonly view?: string | undefined;
  /** The sort, as `age`, `age:asc` or `priority:desc`. */
  readonly order?: string | undefined;
  /** The columns a row shows, comma-separated. */
  readonly fields?: string | undefined;
  readonly density?: "compact" | undefined;
  /** Days finished work stays on a board. */
  readonly done?: number | undefined;
  /** Highlight rules, as JSON. */
  readonly hl?: string | undefined;
  readonly query?: string | undefined;
  readonly area?: string | undefined;
  readonly layout?: "list" | "board" | undefined;
  readonly group?: Grouping | undefined;
  readonly finished?: boolean | undefined;
  readonly sel?: number | undefined;
}

/** The search parameters with every default filled in. */
interface ItemsView {
  readonly view: string | undefined;
  /** The sort chosen; `undefined` for none, when the server's ranking or the default order holds. */
  readonly sort: Sort | undefined;
  readonly columns: readonly ColumnId[];
  readonly density: "comfortable" | "compact";
  readonly done: number;
  readonly highlights: readonly HighlightOutput[];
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
    density: raw["density"] === "compact" ? "compact" : undefined,
    done: typeof raw["done"] === "number" && raw["done"] >= 0 ? raw["done"] : undefined,
    fields: text(raw["fields"]),
    finished: raw["finished"] === true ? true : undefined,
    // The router reads a JSON value in the address as JSON already.
    hl: Array.isArray(raw["hl"]) ? JSON.stringify(raw["hl"]) : text(raw["hl"]),
    order: sortTextOf(raw["order"]),
    view: text(raw["view"]),
    group: grouping(raw["group"]),
    layout: raw["layout"] === "board" ? "board" : undefined,
    query: typeof raw["query"] === "string" ? raw["query"] : undefined,
    sel: selection(raw["sel"]),
  };
}

/** Days finished work stays on a board unless a view says otherwise. */
const defaultDoneDays = 3;

function itemsView(search: ItemsSearch): ItemsView {
  return {
    area: search.area ?? "",
    density: search.density ?? "comfortable",
    done: search.done ?? defaultDoneDays,
    columns: columnsOf(search.fields) ?? defaultColumns,
    finished: search.finished ?? false,
    highlights: highlightsOf(search.hl),
    sort: sortOf(search.order),
    view: search.view,
    group: search.group ?? "none",
    layout: search.layout ?? "list",
    query: search.query ?? "",
    sel: search.sel,
  };
}

/** Team's search parameters: the sprint (the current one unless named, `all` for every one), two toggles, the cards'
 * density, and the chosen card. `insights` is an old link's, from when Insights was a panel on Team: the page sends
 * it on to /insights. */
interface TeamSearch {
  readonly sprint?: string | undefined;
  readonly hideDone?: boolean | undefined;
  readonly hideEmpty?: boolean | undefined;
  readonly density?: "compact" | undefined;
  readonly insights?: boolean | undefined;
  readonly sel?: number | undefined;
}

function validateTeamSearch(raw: Readonly<Record<string, unknown>>): TeamSearch {
  return {
    density: raw["density"] === "compact" ? "compact" : undefined,
    hideDone: raw["hideDone"] === true ? true : undefined,
    hideEmpty: raw["hideEmpty"] === true ? true : undefined,
    insights: raw["insights"] === true ? true : undefined,
    sel: selection(raw["sel"]),
    sprint: typeof raw["sprint"] === "string" ? raw["sprint"] : undefined,
  };
}

/** A person's page's search parameters: their work as a list (the default) or a board by stage, and the chosen
 * item in the peek panel. */
interface PersonSearch {
  readonly layout?: "board" | undefined;
  readonly sel?: number | undefined;
}

function validatePersonSearch(raw: Readonly<Record<string, unknown>>): PersonSearch {
  return {
    layout: raw["layout"] === "board" ? "board" : undefined,
    sel: selection(raw["sel"]),
  };
}

/** Insights' search parameters: what throughput sets beside finished work, started work unless `created`. */
interface InsightsSearch {
  readonly compare?: "created" | undefined;
}

function validateInsightsSearch(raw: Readonly<Record<string, unknown>>): InsightsSearch {
  return { compare: raw["compare"] === "created" ? "created" : undefined };
}

/** Today's search parameters: the chosen item. */
interface TodaySearch {
  readonly sel?: number | undefined;
}

function validateTodaySearch(raw: Readonly<Record<string, unknown>>): TodaySearch {
  return { sel: selection(raw["sel"]) };
}

/** Attention's search parameters: the chosen entry, by its subject and reason. */
interface AttentionSearch {
  readonly entry?: string | undefined;
}

function validateAttentionSearch(raw: Readonly<Record<string, unknown>>): AttentionSearch {
  return { entry: typeof raw["entry"] === "string" ? raw["entry"] : undefined };
}

/** Sprint's search parameters: which sprint, and which figure's list is open below. */
interface SprintSearch {
  readonly path?: string | undefined;
  readonly list?: SprintList | undefined;
}

function validateSprintSearch(raw: Readonly<Record<string, unknown>>): SprintSearch {
  return {
    list: sprintListOf(raw["list"]),
    path: typeof raw["path"] === "string" ? raw["path"] : undefined,
  };
}

/** Inbox's search parameters: the chosen row, 0 once the panel is closed. */
interface InboxSearch {
  readonly item?: number | undefined;
}

function validateInboxSearch(raw: Readonly<Record<string, unknown>>): InboxSearch {
  const item = Number(raw["item"]);
  return { item: Number.isInteger(item) && item >= 0 ? item : undefined };
}

/** Hours' search parameters: the tab, and on My week the Monday of the week shown, this week when left out. */
interface HoursSearch {
  readonly tab?: "team" | undefined;
  readonly from?: string | undefined;
}

/** A Monday as an ISO date, or nothing: a stale or mistyped week falls back to this one. */
function mondayParam(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    return undefined;
  }
  try {
    return Temporal.PlainDate.from(value).dayOfWeek === 1 ? value : undefined;
  } catch {
    return undefined;
  }
}

function validateHoursSearch(raw: Readonly<Record<string, unknown>>): HoursSearch {
  return { from: mondayParam(raw["from"]), tab: raw["tab"] === "team" ? "team" : undefined };
}

export {
  itemsView,
  validateAttentionSearch,
  validateHoursSearch,
  validateInboxSearch,
  validateInsightsSearch,
  validatePersonSearch,
  validateSprintSearch,
  validateItemsSearch,
  validateTeamSearch,
  validateTodaySearch,
  type AttentionSearch,
  type HoursSearch,
  type InboxSearch,
  type InsightsSearch,
  type PersonSearch,
  type SprintSearch,
  type ItemsSearch,
  type ItemsView,
  type TeamSearch,
  type TodaySearch,
};
