/* The sidebar's counts: what needs something on each page, never a total. Today counts what is new to me and the
 * pull requests waiting on me; Attention, its open entries. */

import { useAttention, useToday } from "#board/queues.ts";
import { useBoard } from "#board/store.ts";

function useBadges(): Readonly<Record<string, number>> {
  const seq = useBoard().snapshot?.seq;
  const today = useToday(seq);
  const attention = useAttention(seq);
  const counts: readonly [string, number][] = [
    ["/today", (today?.newToMe.length ?? 0) + (today?.needsMe.length ?? 0)],
    ["/attention", attention?.open ?? 0],
  ];
  return Object.fromEntries(counts.filter(([, count]) => count > 0));
}

export { useBadges };
