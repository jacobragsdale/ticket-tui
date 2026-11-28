/* The sidebar's counts: what needs something on each page, never a total. Today counts what is new to me and the
 * pull requests waiting on me; Attention, its open entries; Inbox, its unread rows. Each person in the sidebar and the
 * jump dialog shows their work in progress, counted as the Team board's lanes count it: Doing and In review. */

import type { RowOutput } from "#api/client.ts";
import { columnOf } from "#board/rows.ts";
import { useInbox } from "#board/inbox.ts";
import { useAttention, useToday } from "#board/queues.ts";
import { useBoard } from "#board/store.ts";

function useBadges(): Readonly<Record<string, number>> {
  const seq = useBoard().snapshot?.seq;
  const today = useToday(seq);
  const attention = useAttention(seq);
  const inbox = useInbox(seq);
  const counts: readonly [string, number][] = [
    ["/today", (today?.newToMe.length ?? 0) + (today?.needsMe.length ?? 0)],
    ["/attention", attention?.open ?? 0],
    ["/inbox", inbox?.unread ?? 0],
  ];
  return Object.fromEntries(counts.filter(([, count]) => count > 0));
}

/** Each assignee's work in progress: their rows in Doing or In review. */
function inProgressByPerson(rows: readonly RowOutput[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const column = columnOf(row);
    if (row.assignee !== null && (column === "doing" || column === "review")) {
      counts.set(row.assignee, (counts.get(row.assignee) ?? 0) + 1);
    }
  }
  return counts;
}

export { inProgressByPerson, useBadges };
