/* Attention: one computed list of what has slipped, each with its reasons. This is the screen that answers "what have
 * we forgotten?". On top, a summary that is also the filter: each reason's count as a bar and each person's as a
 * chip, a click narrowing the list and a second clearing it, and which entries show (open, snoozed, acknowledged) and
 * what groups them (person or reason), all in the address. Each row reads at a glance: its age, id and title, and
 * each reason as a chip. Shift-A acknowledges the chosen line (it comes back after three working days if the reason
 * still holds), Shift-H snoozes it, and acting on an item from anywhere on the board acknowledges it too. */

import {
  ButtonLink,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Page,
  useShortcut,
} from "@basis/ui";
import { Link, getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { AttentionEntryOutput, RowOutput } from "#api/client.ts";
import {
  filteredLines,
  followingLine,
  groupLines,
  reasonLabels,
  statusCounts,
} from "#board/attention.ts";
import type { AttentionFilter, Line, LineGroup } from "#board/attention.ts";
import { filterQuery } from "#board/filters.ts";
import type { AttentionSearch } from "#board/page-search.ts";
import type { ItemActions } from "#board/item-actions.ts";
import { useItemActions } from "#board/item-actions.ts";
import { useAttention, useMark, workingDaysFromNow } from "#board/queues.ts";
import { useWide } from "#board/screen.ts";
import { useStepKeys } from "#board/walk.ts";
import { personWords } from "#board/people.ts";
import { useBoard } from "#board/store.ts";
import { AttentionRow } from "#components/attention-parts.tsx";
import { AttentionSummary } from "#components/attention-summary.tsx";
import { ItemPanel } from "#components/item-panel.tsx";
import { PersonLink } from "#components/links.tsx";

const route = getRouteApi("/attention");

/** Working days a snooze from the keyboard lasts. */
const keySnoozeDays = 3;

/** The page's state: the entries, the filter, the lines in the order shown, the chosen line and its row, and what
 * acts on it. */
interface AttentionState {
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly entries: readonly AttentionEntryOutput[] | undefined;
  readonly filter: AttentionFilter;
  readonly by: "person" | "reason";
  readonly groups: readonly LineGroup[];
  readonly lines: readonly Line[];
  readonly chosen: Line | undefined;
  readonly chosenRow: RowOutput | undefined;
  readonly actions: ItemActions;
  readonly choose: (line: Line) => void;
}

function filterOf(search: AttentionSearch): AttentionFilter {
  return { person: search.person, reason: search.reason, status: search.status ?? "open" };
}

function chosenLine(
  list: Parameters<typeof followingLine>[0],
  lines: readonly Line[],
  entry: string | undefined,
  wide: boolean,
): Line | undefined {
  if (entry === "") {
    return undefined;
  }
  const first = wide ? lines[0] : undefined;
  if (entry === undefined) {
    return first;
  }
  return lines.find((line) => line.key === entry) ?? followingLine(list, entry, lines) ?? first;
}

/** What the address shows of the entries: the filter, the grouping, the groups and their lines in order, and the
 * chosen line: the address's, or the one after it once it has left the list (acknowledged or snoozed), else the first
 * on a screen wide enough for the panel to sit beside the list, or none once the panel is closed (an empty `entry`). */
function shownOf(
  entries: readonly AttentionEntryOutput[] | undefined,
  search: AttentionSearch,
  wide: boolean,
): Pick<AttentionState, "filter" | "by" | "groups" | "lines" | "chosen"> {
  const filter = filterOf(search);
  const by = search.group ?? "person";
  const groups = groupLines(filteredLines(entries ?? [], filter), by);
  const lines = groups.flatMap((group) => group.lines);
  return {
    by,
    chosen: chosenLine({ by, entries: entries ?? [], filter }, lines, search.entry, wide),
    filter,
    groups,
    lines,
  };
}

function useAttentionState(): AttentionState {
  const search = route.useSearch();
  const board = useBoard();
  const navigate = useNavigate({ from: "/attention" });
  const entries = useAttention(board.snapshot?.seq)?.entries;
  const { filter, by, groups, lines, chosen } = shownOf(entries, search, useWide());
  const item = chosen?.entries[0]?.item;
  const chosenRow = item === null || item === undefined ? undefined : board.byId.get(item);
  return {
    actions: useItemActions(board.snapshot, chosenRow === undefined ? [] : [chosenRow]),
    by,
    byId: board.byId,
    choose: (line) => {
      navigate({ replace: true, search: (before) => ({ ...before, entry: line.key }) }).catch(
        reportError,
      );
    },
    chosen,
    chosenRow,
    entries,
    filter,
    groups,
    lines,
  };
}

function useAttentionKeys(state: AttentionState): void {
  const mark = useMark();
  useStepKeys(state.lines, state.chosen, state.choose, "entry");
  // Acknowledged and snoozed lines offer only Bring back, so the keys act on open lines alone.
  const open = state.filter.status === "open";
  useShortcut("shift+a", "Acknowledge", () => {
    for (const entry of open ? (state.chosen?.entries ?? []) : []) {
      mark({ kind: "ack", reason: entry.reason, subject: entry.subject });
    }
  });
  useShortcut("shift+h", "Snooze", () => {
    const first = state.chosen?.entries[0];
    if (open && first !== undefined) {
      mark({ kind: "snooze", subject: first.subject, until: workingDaysFromNow(keySnoozeDays) });
    }
  });
}

function GroupHeading({ group }: { readonly group: LineGroup }): ReactElement {
  const { snapshot } = useBoard();
  const count = <span className="text-muted-foreground tabular-nums">{group.lines.length}</span>;
  if (group.person === undefined) {
    return (
      <h2 className="flex min-h-8 items-center gap-2 text-sm font-medium">
        {group.reason === undefined ? null : reasonLabels[group.reason]} {count}
      </h2>
    );
  }
  const unassigned = group.person === "Unassigned";
  return (
    <h2 className="flex min-h-8 items-center gap-2 text-sm font-medium">
      <PersonLink name={unassigned ? null : group.person} />
      {count}
      {unassigned ? null : (
        <ButtonLink
          variant="link"
          size="xs"
          render={
            <Link
              to="/items"
              search={{ query: `${filterQuery("assignee", group.person)} state:@open` }}
            />
          }
        >
          Walk {personWords(snapshot?.me === group.person).heading} work
        </ButtonLink>
      )}
    </h2>
  );
}

function Nothing({ state }: { readonly state: AttentionState }): ReactElement {
  const clear =
    state.filter.status === "open" &&
    state.filter.reason === undefined &&
    state.filter.person === undefined;
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{clear ? "Nothing has slipped" : "Nothing here"}</EmptyTitle>
        <EmptyDescription>
          {clear
            ? "No work is stuck, quiet, blocked or forgotten, and nobody is over the limit or idle."
            : "No entry matches the filters above; clear them to see the rest."}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function AttentionList({ state }: { readonly state: AttentionState }): ReactElement {
  if (state.lines.length === 0) {
    return <Nothing state={state} />;
  }
  return (
    <div className="flex flex-col gap-4">
      {state.groups.map((group) => (
        <section
          key={group.key}
          aria-label={group.reason === undefined ? group.key : reasonLabels[group.reason]}
          className="flex flex-col"
        >
          <GroupHeading group={group} />
          <ul className="flex flex-col">
            {group.lines.map((line) => {
              const item = line.entries[0]?.item;
              return (
                <AttentionRow
                  key={line.key}
                  line={line}
                  row={item === null || item === undefined ? undefined : state.byId.get(item)}
                  chosen={line === state.chosen}
                  choose={state.choose}
                  showPerson={state.by === "reason"}
                />
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function AttentionPage(): ReactElement {
  const state = useAttentionState();
  useAttentionKeys(state);
  const { chosenRow, actions, choose } = state;
  const navigate = useNavigate({ from: "/attention" });
  const { open } = statusCounts(state.entries ?? []);
  return (
    <Page
      title="Attention"
      description={`${String(open)} open · what has slipped, and why`}
      layout="fill"
    >
      {actions.dialog}
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-auto pb-4">
          {state.entries === undefined ? null : (
            <AttentionSummary entries={state.entries} filter={state.filter} group={state.by} />
          )}
          {state.entries === undefined ? null : <AttentionList state={state} />}
        </div>
        {chosenRow === undefined ? null : (
          <ItemPanel
            id={chosenRow.id}
            row={chosenRow}
            actions={actions}
            order={[...new Set(state.lines.flatMap((line) => line.entries[0]?.item ?? []))]}
            onChoose={(id) => {
              const line = state.lines.find((entry) => entry.entries[0]?.item === id);
              if (line === undefined) {
                // A parent or child named in the details, with no line of its own here: its page.
                navigate({ params: { id: String(id) }, replace: true, to: "/items/$id" }).catch(
                  reportError,
                );
              } else {
                choose(line);
              }
            }}
            onClose={() => {
              // Closing the panel is a step of its own, as on every page: Back opens it again.
              navigate({ search: (before) => ({ ...before, entry: "" }) }).catch(reportError);
            }}
          />
        )}
      </div>
    </Page>
  );
}

export { AttentionPage };
