/* Attention: one computed list of what has slipped, each with its reason, grouped by person. This is the screen that
 * answers "what have we forgotten?". A acknowledges the chosen entry (it comes back after three working days if the
 * reason still holds), H snoozes it until a date or until something happens on the item, whichever comes first, and
 * acting on an item from anywhere on the board acknowledges it too. Snoozed and acknowledged entries are listed,
 * folded, at the foot. */

import { Badge, ButtonLink, Page, useShortcut } from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { AttentionEntryOutput, RowOutput } from "#api/client.ts";
import { grouped, linesOf } from "#board/attention.ts";
import type { Line } from "#board/attention.ts";
import type { ItemActions } from "#board/item-actions.ts";
import { useItemActions } from "#board/item-actions.ts";
import { useAttention, useMark, workingDaysFromNow } from "#board/queues.ts";
import { EntryLine, Folded } from "#components/attention-parts.tsx";
import { useBoard } from "#board/store.ts";
import { ItemPanel } from "#components/item-panel.tsx";
import { PersonLink } from "#components/links.tsx";

const route = getRouteApi("/attention");

/** Working days a snooze from the keyboard lasts. */
const keySnoozeDays = 3;

/** The page's state: the entries, the lines in the order shown, the chosen line and its row, and what acts on it. */
interface AttentionState {
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly entries: readonly AttentionEntryOutput[];
  readonly open: readonly AttentionEntryOutput[];
  readonly lines: readonly Line[];
  readonly chosen: Line | undefined;
  readonly chosenRow: RowOutput | undefined;
  readonly actions: ItemActions;
  readonly choose: (line: Line) => void;
}

/** The lines in the order the page shows them, each person's group in turn, an item's reasons on one line, and the
 * chosen one: the address's, else the first, or none once the panel is closed. */
function linesAndChoice(
  entries: readonly AttentionEntryOutput[],
  wanted: string | undefined,
): { readonly lines: readonly Line[]; readonly chosen: Line | undefined } {
  const lines = grouped(entries.filter((entry) => entry.status === "open")).flatMap(([, list]) =>
    linesOf(list),
  );
  // An empty entry is the panel closed; none at all is the first line.
  const chosen =
    wanted === "" ? undefined : (lines.find((line) => line.key === wanted) ?? lines[0]);
  return { chosen, lines };
}

function useAttentionState(): AttentionState {
  const search = route.useSearch();
  const board = useBoard();
  const navigate = useNavigate({ from: "/attention" });
  const entries = useAttention(board.snapshot?.seq)?.entries ?? [];
  const { lines, chosen } = linesAndChoice(entries, search.entry);
  const item = chosen?.entries[0]?.item;
  const chosenRow = item === null || item === undefined ? undefined : board.byId.get(item);
  return {
    actions: useItemActions(board.snapshot, chosenRow === undefined ? [] : [chosenRow]),
    byId: board.byId,
    choose: (line) => {
      navigate({ replace: true, search: { entry: line.key } }).catch(reportError);
    },
    chosen,
    chosenRow,
    entries,
    lines,
    open: entries.filter((entry) => entry.status === "open"),
  };
}

function useAttentionKeys(state: AttentionState): void {
  const mark = useMark();
  const step = (by: number): void => {
    const at = state.chosen === undefined ? -1 : state.lines.indexOf(state.chosen);
    const next = state.lines[Math.max(0, Math.min(state.lines.length - 1, at + by))];
    if (next !== undefined) {
      state.choose(next);
    }
  };
  useShortcut("j", "Next entry", () => {
    step(1);
  });
  useShortcut("k", "Previous entry", () => {
    step(-1);
  });
  useShortcut("shift+a", "Acknowledge", () => {
    for (const entry of state.chosen?.entries ?? []) {
      mark({ kind: "ack", reason: entry.reason, subject: entry.subject });
    }
  });
  useShortcut("shift+h", "Snooze", () => {
    const first = state.chosen?.entries[0];
    if (first !== undefined) {
      mark({ kind: "snooze", subject: first.subject, until: workingDaysFromNow(keySnoozeDays) });
    }
  });
}

function AttentionPage(): ReactElement {
  const state = useAttentionState();
  useAttentionKeys(state);
  const { open, entries, chosen, chosenRow, actions, choose } = state;
  const navigate = useNavigate({ from: "/attention" });
  const board = { byId: state.byId };
  return (
    <Page
      title="Attention"
      description={`${String(open.length)} open · grouped by person · Shift-A acknowledge · Shift-H snooze`}
      layout="fill"
    >
      {actions.dialog}
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto">
          {open.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing needs a conversation.</p>
          ) : null}
          {grouped(open).map(([person, list]) => (
            <section key={person} aria-label={person} className="flex flex-col gap-1">
              <h2 className="flex items-center gap-2 text-sm font-medium">
                <PersonLink name={person === "Unassigned" ? null : person} />{" "}
                <Badge variant="outline">{list.length}</Badge>
                {person === "Unassigned" ? null : (
                  <ButtonLink
                    variant="link"
                    size="xs"
                    href={`/items?query=${encodeURIComponent(`assignee:"${person}" state:@open`)}`}
                  >
                    Walk their work
                  </ButtonLink>
                )}
              </h2>
              <ul className="flex flex-col">
                {linesOf(list).map((line) => (
                  <EntryLine
                    key={line.key}
                    line={line}
                    row={
                      line.entries[0]?.item === null
                        ? undefined
                        : board.byId.get(line.entries[0]?.item ?? 0)
                    }
                    chosen={line === chosen}
                    choose={choose}
                  />
                ))}
              </ul>
            </section>
          ))}
          <Folded
            title="Snoozed"
            entries={entries.filter((entry) => entry.status === "snoozed")}
            byId={board.byId}
            choose={choose}
          />
          <Folded
            title="Acknowledged"
            entries={entries.filter((entry) => entry.status === "acked")}
            byId={board.byId}
            choose={choose}
          />
        </div>
        {chosenRow === undefined ? null : (
          <ItemPanel
            id={chosenRow.id}
            row={chosenRow}
            actions={actions}
            order={state.lines.flatMap((line) => line.entries[0]?.item ?? [])}
            onChoose={(id) => {
              const line = state.lines.find((entry) => entry.entries[0]?.item === id);
              if (line !== undefined) {
                choose(line);
              }
            }}
            onClose={() => {
              navigate({ replace: true, search: { entry: "" } }).catch(reportError);
            }}
          />
        )}
      </div>
    </Page>
  );
}

export { AttentionPage };
