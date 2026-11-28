/* The search parameters of every page but Items, whose own are in search.ts: each is optional, so a link names only
 * what it changes, and one a stale link holds that the page cannot take is dropped rather than failing the page. */

import { reasonOf } from "#board/attention.ts";
import type { Reason } from "#board/attention.ts";
import { changeKindOf } from "#board/inbox-changes.ts";
import type { ChangeKind } from "#board/inbox-changes.ts";
import { sprintListOf } from "#board/sprint.ts";
import type { SprintList } from "#board/sprint.ts";

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function selection(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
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
  validateAttentionSearch,
  validateHoursSearch,
  validateInboxSearch,
  validateInsightsSearch,
  validatePersonSearch,
  validateSprintSearch,
  validateTeamSearch,
  validateTodaySearch,
  type AttentionSearch,
  type HoursSearch,
  type InboxSearch,
  type InsightsSearch,
  type PersonSearch,
  type SprintSearch,
  type TeamSearch,
  type TodaySearch,
};
