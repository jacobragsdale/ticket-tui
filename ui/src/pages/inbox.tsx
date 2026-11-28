/* Inbox: what changed since I last looked, one row per work item, built from the history the sync reads, so it fills
 * while the browser is shut. My own changes are left out, and a new change makes a row unread again. Choosing a row
 * reads it; Shift-E finishes it, Shift-H snoozes it to the next working morning, Shift-M mutes it until it is assigned
 * to me. */

import { Badge, Button, Page, useShortcut } from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { InboxRowOutput, RowOutput } from "#api/client.ts";
import { useItemActions } from "#board/item-actions.ts";
import { ago, summary, useInbox, useMarkInbox } from "#board/inbox.ts";
import { useBoard } from "#board/store.ts";
import { Detail } from "#components/detail.tsx";

const route = getRouteApi("/inbox");

function InboxLine({
  row,
  chosen,
  now,
  onChoose,
}: {
  readonly row: InboxRowOutput;
  readonly chosen: boolean;
  readonly now: number;
  readonly onChoose: (item: number) => void;
}): ReactElement {
  return (
    <li>
      <Button
        variant={chosen ? "secondary" : "ghost"}
        className="w-full"
        onClick={() => {
          onChoose(row.item);
        }}
      >
        <span className="flex w-full min-w-0 gap-3 text-left">
          <span className="tabular-nums text-muted-foreground">{row.item}</span>
          <span className={row.unread ? "w-56 truncate font-semibold" : "w-56 truncate"}>
            {row.title}
          </span>
          <span className="flex-1 truncate text-muted-foreground">{summary(row.changes)}</span>
          <span className="tabular-nums text-muted-foreground">{ago(row.latest, now)}</span>
        </span>
      </Button>
    </li>
  );
}

/** The rows, the chosen one, and moving through them from the keyboard. */
function useInboxState(): {
  readonly rows: readonly InboxRowOutput[];
  readonly now: number;
  readonly chosen: InboxRowOutput | undefined;
  readonly choose: (item: number) => void;
  readonly step: (by: number) => void;
} {
  const search = route.useSearch();
  const navigate = useNavigate({ from: "/inbox" });
  const mark = useMarkInbox();
  const inbox = useInbox(useBoard().snapshot?.seq);
  const rows = inbox?.rows ?? [];
  const now = inbox === undefined ? 0 : Date.parse(inbox.now);
  const chosen = rows.find((row) => row.item === search.item) ?? rows[0];
  const choose = (item: number): void => {
    navigate({ search: { item } }).catch(reportError);
    if (rows.find((row) => row.item === item)?.unread === true) {
      mark({ action: "read", item });
    }
  };
  const step = (by: number): void => {
    const at = chosen === undefined ? -1 : rows.indexOf(chosen);
    const next = rows[Math.min(rows.length - 1, Math.max(0, at + by))];
    if (next !== undefined) {
      choose(next.item);
    }
  };
  return { choose, chosen, now, rows, step };
}

function useInboxKeys(chosen: InboxRowOutput | undefined, step: (by: number) => void): void {
  const mark = useMarkInbox();
  const act = (action: "done" | "snooze" | "mute"): void => {
    if (chosen !== undefined) {
      mark({ action, item: chosen.item });
    }
  };
  useShortcut("j", "Next row", () => {
    step(1);
  });
  useShortcut("k", "Previous row", () => {
    step(-1);
  });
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

function InboxDetail({
  id,
  row,
}: {
  readonly id: number;
  readonly row: RowOutput | undefined;
}): ReactElement {
  const actions = useItemActions(useBoard().snapshot, row === undefined ? [] : [row]);
  return (
    <aside aria-label="Item" className="w-96 shrink-0 overflow-auto border-l border-border pl-3">
      <Detail
        id={id}
        row={row}
        onEditField={actions.handleEditField}
        onComment={(text) => {
          actions.comment(id, text);
        }}
        onSaveText={(field, text) => {
          actions.edit([id], field, text);
        }}
      />
    </aside>
  );
}

function InboxPage(): ReactElement {
  const { rows, now, chosen, choose, step } = useInboxState();
  const board = useBoard();
  useInboxKeys(chosen, step);
  const unread = rows.filter((row) => row.unread).length;
  const chosenRow = chosen === undefined ? undefined : board.byId.get(chosen.item);
  return (
    <Page title="Inbox" layout="fill">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Badge variant="outline">{unread} unread</Badge>
        <span>Shift-E done · Shift-H snooze · Shift-M mute</span>
      </div>
      <div className="flex min-h-0 flex-1 gap-4">
        <ul className="flex min-w-0 flex-1 flex-col overflow-auto">
          {rows.map((row) => (
            <InboxLine
              key={row.item}
              row={row}
              chosen={row.item === chosen?.item}
              now={now}
              onChoose={choose}
            />
          ))}
        </ul>
        {chosen === undefined ? null : <InboxDetail id={chosen.item} row={chosenRow} />}
      </div>
    </Page>
  );
}

export { InboxPage };
