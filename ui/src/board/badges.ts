/* The sidebar's counts: what needs something on each page, never a total. Today counts what is new to me and the
 * pull requests waiting on me; Attention, the lines its page lists, a subject once however many reasons it is open
 * for; Inbox, its unread rows. Each person in the sidebar and the jump dialog shows their work in progress, counted
 * as Team's lane header and the hover card count it (`inProgressWork`): Doing and In review, containers left out. */

import type { RowOutput } from "#api/client.ts";
import { useInbox } from "#board/inbox.ts";
import { inProgressWork } from "#board/people.ts";
import { useAttention, useToday } from "#board/queues.ts";
import { useBoard } from "#board/store.ts";

/** How many lines Attention lists as open: a work item or a person once, whatever number of reasons it is open for. */
function openSubjects(
  entries: readonly { readonly status: string; readonly subject: string }[],
): number {
  return new Set(entries.filter((entry) => entry.status === "open").map((entry) => entry.subject))
    .size;
}

function useBadges(): Readonly<Record<string, number>> {
  const seq = useBoard().snapshot?.seq;
  const today = useToday(seq);
  const attention = useAttention(seq);
  const inbox = useInbox(seq);
  const counts: readonly [string, number][] = [
    ["/today", (today?.newToMe.length ?? 0) + (today?.needsMe.length ?? 0)],
    ["/attention", openSubjects(attention?.entries ?? [])],
    ["/inbox", inbox?.unread ?? 0],
  ];
  return Object.fromEntries(counts.filter(([, count]) => count > 0));
}

/** Each assignee's work in progress: their rows in Doing or In review, containers left out. */
function inProgressByPerson(rows: readonly RowOutput[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.assignee !== null && inProgressWork(row)) {
      counts.set(row.assignee, (counts.get(row.assignee) ?? 0) + 1);
    }
  }
  return counts;
}

export { inProgressByPerson, useBadges };
