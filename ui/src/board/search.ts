/* The Items page's search parameters: the query, the area, the layout, the grouping, whether finished work shows,
 * and the chosen item. Each is optional, so a link names only what it changes, and one a stale link holds that the
 * page cannot take is dropped rather than failing the page. */

import { reasonOf } from "#board/attention.ts";
import type { Reason } from "#board/attention.ts";
import { changeKindOf } from "#board/inbox-changes.ts";
import type { ChangeKind } from "#board/inbox-changes.ts";
import { sprintListOf } from "#board/sprint.ts";
import type { SprintList } from "#board/sprint.ts";
import type { HighlightOutput } from "#api/client.ts";
import { columnsOf, defaultColumns } from "#board/columns.ts";
import type { ColumnId } from "#board/columns.ts";
import { highlightsOf, sortOf, sortTextOf } from "#board/display.ts";
import type { Sort } from "#board/display.ts";
import { filterQuery } from "#board/filters.ts";
import { pivotFieldOf } from "#board/items-pivot.ts";
import type { PivotField } from "#board/items-pivot.ts";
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
  /** An area every row is narrowed to, from before the area was a filter like any other: read into the query. */
  readonly area?: string | undefined;
  readonly layout?: "list" | "board" | "matrix" | undefined;
  /** A list's groups, a board's lanes, a matrix's rows. */
  readonly group?: Grouping | undefined;
  /** The field a board's or a matrix's columns are by: `stage` unless set. */
  readonly columns?: PivotField | undefined;
  /** What a matrix's cells count: rows unless `hours`, their remaining hours. */
  readonly measure?: "hours" | undefined;
  /** The matrix cell whose rows show beneath it, by its row's and its column's key: `["Avery Chen","doing"]`. */
  readonly cell?: readonly [string, string] | undefined;
  /** Whether the summary strip shows. */
  readonly summary?: boolean | undefined;
  readonly finished?: boolean | undefined;
  readonly sel?: number | undefined;
}

/** A matrix cell, by its row's key and its column's key. */
interface MatrixCell {
  readonly row: string;
  readonly column: string;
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
  /** The query, an old link's area read into it. */
  readonly query: string;
  /** Always empty: kept for the saved views' `web.area`, which the query now holds. */
  readonly area: string;
  readonly layout: "list" | "board" | "matrix";
  readonly group: Grouping;
  /** The field a board's or a matrix's columns are by. */
  readonly across: PivotField;
  readonly measure: "count" | "hours";
  readonly cell: MatrixCell | undefined;
  readonly summary: boolean;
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

function layoutOf(value: unknown): "board" | "matrix" | undefined {
  return value === "board" || value === "matrix" ? value : undefined;
}

/** A matrix cell from the address, where the router has read its JSON already; `undefined` for anything else. */
function cellOf(value: unknown): MatrixCell | undefined {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!Array.isArray(parsed)) {
    return undefined;
  }
  const pair: readonly unknown[] = parsed;
  const [row, column] = pair;
  return pair.length === 2 && typeof row === "string" && typeof column === "string"
    ? { column, row }
    : undefined;
}

/** The search parameters a URL holds, as the page takes them: TanStack Router's `validateSearch`. */
function validateItemsSearch(raw: Readonly<Record<string, unknown>>): ItemsSearch {
  const cell = cellOf(raw["cell"]);
  return {
    area: text(raw["area"]),
    cell: cell === undefined ? undefined : [cell.row, cell.column],
    columns: pivotFieldOf(raw["columns"]),
    density: raw["density"] === "compact" ? "compact" : undefined,
    done: typeof raw["done"] === "number" && raw["done"] >= 0 ? raw["done"] : undefined,
    fields: text(raw["fields"]),
    finished: raw["finished"] === true ? true : undefined,
    // The router reads a JSON value in the address as JSON already.
    hl: Array.isArray(raw["hl"]) ? JSON.stringify(raw["hl"]) : text(raw["hl"]),
    measure: raw["measure"] === "hours" ? "hours" : undefined,
    order: sortTextOf(raw["order"]),
    view: text(raw["view"]),
    group: grouping(raw["group"]),
    layout: layoutOf(raw["layout"]),
    query: typeof raw["query"] === "string" ? raw["query"] : undefined,
    sel: selection(raw["sel"]),
    summary: raw["summary"] === true ? true : undefined,
  };
}

/** Days finished work stays on a board unless a view says otherwise. */
const defaultDoneDays = 3;

/** The query with an old link's area read into it, as the token that selects the area. */
function withArea(query: string, area: string | undefined): string {
  if (area === undefined || area === "") {
    return query;
  }
  const token = filterQuery("area", area);
  return query.trim() === "" ? token : `${query.trimEnd()} ${token}`;
}

function itemsView(search: ItemsSearch): ItemsView {
  return {
    across: search.columns ?? "stage",
    area: "",
    cell: cellOf(search.cell),
    density: search.density ?? "comfortable",
    done: search.done ?? defaultDoneDays,
    columns: columnsOf(search.fields) ?? defaultColumns,
    finished: search.finished ?? false,
    highlights: highlightsOf(search.hl),
    measure: search.measure ?? "count",
    sort: sortOf(search.order),
    summary: search.summary ?? false,
    view: search.view,
    group: search.group ?? "none",
    layout: search.layout ?? "list",
    query: withArea(search.query ?? "", search.area),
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

/** Attention's search parameters: the chosen entry, by its subject and reason; the reason and the person the list is
 * narrowed to; which entries it shows (open unless `snoozed` or `acked`); and what groups it (person unless
 * `reason`). */
interface AttentionSearch {
  readonly entry?: string | undefined;
  readonly reason?: Reason | undefined;
  readonly person?: string | undefined;
  readonly status?: "snoozed" | "acked" | undefined;
  readonly group?: "reason" | undefined;
}

function validateAttentionSearch(raw: Readonly<Record<string, unknown>>): AttentionSearch {
  const { status } = raw;
  return {
    entry: typeof raw["entry"] === "string" ? raw["entry"] : undefined,
    group: raw["group"] === "reason" ? "reason" : undefined,
    person: text(raw["person"]),
    reason: reasonOf(raw["reason"]),
    status: status === "snoozed" || status === "acked" ? status : undefined,
  };
}

/** Sprint's search parameters: which sprint, which figure's list is open below, narrowed to whose work (a name, or
 * `@none` for unassigned), and the item chosen in it. */
interface SprintSearch {
  readonly path?: string | undefined;
  readonly list?: SprintList | undefined;
  readonly person?: string | undefined;
  readonly sel?: number | undefined;
}

function validateSprintSearch(raw: Readonly<Record<string, unknown>>): SprintSearch {
  return {
    list: sprintListOf(raw["list"]),
    path: typeof raw["path"] === "string" ? raw["path"] : undefined,
    person: text(raw["person"]),
    sel: selection(raw["sel"]),
  };
}

/** Inbox's search parameters: the chosen row, 0 once the panel is closed; unread rows only (`show=unread`); and
 * rows with a change of one kind. */
interface InboxSearch {
  readonly item?: number | undefined;
  readonly show?: "unread" | undefined;
  readonly kind?: ChangeKind | undefined;
}

function validateInboxSearch(raw: Readonly<Record<string, unknown>>): InboxSearch {
  const item = Number(raw["item"]);
  return {
    item: Number.isInteger(item) && item >= 0 ? item : undefined,
    kind: changeKindOf(raw["kind"]),
    show: raw["show"] === "unread" ? "unread" : undefined,
  };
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
  type MatrixCell,
  type TeamSearch,
  type TodaySearch,
};
