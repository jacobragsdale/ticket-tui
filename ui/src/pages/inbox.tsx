/* Inbox: what changed since I last looked, one row per work item, built from the history the sync reads, so it fills
 * while the browser is shut. My own changes are left out, and a new change makes a row unread again. Rows are grouped
 * by the day of their latest change, newest first, an unread one marked by a dot and weight; each says its changes
 * in pieces with who made them. Filters (unread, kind of change) are in the address. Choosing a row reads it;
 * Shift-E finishes it, Shift-H snoozes it to the next working morning, Shift-M mutes it until it is assigned to me. */

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Page,
  defaultZone,
  useShortcut,
} from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { InboxRowOutput } from "#api/client.ts";
import { byDay, rowMatches } from "#board/inbox-changes.ts";
import type { InboxFilter } from "#board/inbox-changes.ts";
import { useInbox, useMarkInbox } from "#board/inbox.ts";
import { useItemActions } from "#board/item-actions.ts";
import { useWide } from "#board/attention-screen.ts";
import { useStepKeys } from "#board/walk.ts";
import { useBoard } from "#board/store.ts";
import { InboxLine } from "#components/inbox-parts.tsx";
import { InboxToolbar } from "#components/inbox-toolbar.tsx";
import { ItemPanel } from "#components/item-panel.tsx";
import { RelativeTime } from "#components/links.tsx";

const route = getRouteApi("/inbox");

const sectionLabel = "text-xs font-medium tracking-wide text-muted-foreground uppercase";

interface InboxState {
  readonly all: readonly InboxRowOutput[];
  /** The rows the filters leave, in the order shown. */
  readonly rows: readonly InboxRowOutput[];
  readonly now: string | undefined;
  readonly filter: InboxFilter;
  readonly chosen: InboxRowOutput | undefined;
  readonly choose: (item: number) => void;
  /** Marks a row done, snoozed or muted; the chosen row hands the choice to the next one first, since it leaves. */
  readonly handleAct: (action: "done" | "snooze" | "mute", item: number) => void;
}

/** The chosen row: the address's; none for item 0, the panel closed; else the first shown, on a screen wide enough to
 * show the panel beside the list. */
function chosenOf(
  all: readonly InboxRowOutput[],
  rows: readonly InboxRowOutput[],
  item: number | undefined,
  wide: boolean,
): InboxRowOutput | undefined {
  if (item === 0) {
    return undefined;
  }
  return all.find((row) => row.item === item) ?? (wide ? rows[0] : undefined);
}

/** The rows, the filters, the chosen row, and moving through them from the keyboard. */
function useInboxState(): InboxState {
  const search = route.useSearch();
  const navigate = useNavigate({ from: "/inbox" });
  const mark = useMarkInbox();
  const inbox = useInbox(useBoard().snapshot?.seq);
  const all = inbox?.rows ?? [];
  const filter: InboxFilter = { kind: search.kind, unread: search.show === "unread" };
  // The chosen row stays where it is while it is chosen, though reading it took it out of Unread.
  const rows = all.filter((row) => rowMatches(row, filter) || row.item === search.item);
  const chosen = chosenOf(all, rows, search.item, useWide());
  const choose = (item: number): void => {
    navigate({ replace: true, search: (before) => ({ ...before, item }) }).catch(reportError);
    if (all.find((row) => row.item === item)?.unread === true) {
      mark({ action: "read", item });
    }
  };
  return {
    handleAct: (action, item) => {
      if (item === chosen?.item) {
        const at = rows.indexOf(chosen);
        const next = rows[at + 1] ?? rows[at - 1];
        if (next !== undefined) {
          choose(next.item);
        }
      }
      mark({ action, item });
    },
    all,
    choose,
    chosen,
    filter,
    now: inbox?.now,
    rows,
  };
}

function useInboxKeys(state: InboxState): void {
  const act = (action: "done" | "snooze" | "mute"): void => {
    if (state.chosen !== undefined) {
      state.handleAct(action, state.chosen.item);
    }
  };
  useStepKeys(
    state.rows,
    state.chosen,
    (row) => {
      state.choose(row.item);
    },
    "row",
  );
  useShortcut("shift+e", "Done", () => {
    act("done");
  });
  useShortcut("shift+h", "Snooze to the next working morning", () => {
    act("snooze");
  });
  useShortcut("shift+m", "Mute until assigned to me", () => {
    act("mute");
  });
}

/** What an empty list says: nothing new since the newest change already read, or nothing at all. */
function Nothing({ state }: { readonly state: InboxState }): ReactElement {
  const [newest] = state.all;
  const filtered = state.filter.kind !== undefined || (state.filter.unread && state.all.length > 0);
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>
          {newest === undefined ? (
            "Nothing new in the last two weeks"
          ) : (
            <>
              Nothing new since <RelativeTime value={newest.latest} />
            </>
          )}
        </EmptyTitle>
        <EmptyDescription>
          {filtered
            ? "No row matches the filters above; show All to see the rest."
            : "Changes others make to the team's work show here as the sync reads them."}
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function InboxList({
  state,
  zone,
}: {
  readonly state: InboxState;
  readonly zone: string;
}): ReactElement | null {
  const board = useBoard();
  const states = board.snapshot?.states ?? [];
  const handleChoose = state.choose;
  if (state.now === undefined) {
    return null;
  }
  if (state.rows.length === 0) {
    return <Nothing state={state} />;
  }
  return (
    <div className="flex flex-col gap-4">
      {byDay(state.rows, state.now, zone).map((day) => (
        <section key={day.key} aria-labelledby={`inbox-${day.key}`} className="flex flex-col gap-1">
          <h2 id={`inbox-${day.key}`} className={sectionLabel}>
            {day.label}
          </h2>
          <ul className="flex flex-col">
            {day.rows.map((row) => (
              <InboxLine
                key={row.item}
                row={row}
                item={board.byId.get(row.item)}
                states={states}
                chosen={row.item === state.chosen?.item}
                onChoose={handleChoose}
                onAct={state.handleAct}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function InboxPage(): ReactElement {
  const state = useInboxState();
  const { chosen, choose, rows } = state;
  const board = useBoard();
  useInboxKeys(state);
  const chosenRow = chosen === undefined ? undefined : board.byId.get(chosen.item);
  const actions = useItemActions(board.snapshot, chosenRow === undefined ? [] : [chosenRow]);
  const navigate = useNavigate({ from: "/inbox" });
  return (
    <Page title="Inbox" layout="fill">
      {actions.dialog}
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-auto pb-4">
          <InboxToolbar rows={state.all} shown={rows} filter={state.filter} />
          <InboxList state={state} zone={defaultZone} />
        </div>
        {chosen === undefined ? null : (
          <ItemPanel
            id={chosen.item}
            row={chosenRow}
            actions={actions}
            order={rows.map((row) => row.item)}
            onChoose={choose}
            onClose={() => {
              // Closing the panel is a step of its own, as on every page: Back opens it again.
              navigate({ search: (before) => ({ ...before, item: 0 }) }).catch(reportError);
            }}
          />
        )}
      </div>
    </Page>
  );
}

export { InboxPage };
