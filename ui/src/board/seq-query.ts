/* A read the page asks again whenever the board's rows change: keyed on what it is for (a person, a sprint, a week)
 * and then the snapshot's `seq`, so a new sequence number asks again. Until the new answer lands, the one before stays
 * on the page, as long as it was for the same thing: a page that went blank at each tick would lose its scroll and the
 * row under the pointer, and one that kept another person's answer would show it under this person's name. */

import { hashKey, useQuery } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";

interface SeqQueryOptions<Answer> {
  /** Further conditions for asking, beside the snapshot having landed. */
  readonly enabled?: boolean;
  /** How many of the key's last parts may change with the answer before still shown, as a week of the same person's
   * hours stays while the next week's loads; none unless set. */
  readonly varying?: number;
  /** Whether an answer asked under another key is for the same thing all the same, as the current sprint's answer is
   * for the address that names its path. */
  readonly sameAs?: (previous: Answer) => boolean;
  readonly retry?: boolean;
  /** How long an answer for the same sequence number stays fresh: for ever by default. */
  readonly staleTime?: number;
}

function useSeqQuery<Answer>(
  key: readonly unknown[],
  seq: number | undefined,
  fetch: () => Promise<Answer>,
  options: SeqQueryOptions<Answer> = {},
): UseQueryResult<Answer> {
  const subjectOf = (whole: readonly unknown[]): string =>
    hashKey(whole.slice(0, whole.length - (options.varying ?? 0)));
  const subject = subjectOf(key);
  return useQuery({
    enabled: (options.enabled ?? true) && seq !== undefined,
    placeholderData: (previous, previousQuery) =>
      previous !== undefined &&
      ((previousQuery !== undefined &&
        subjectOf(previousQuery.queryKey.slice(0, -1)) === subject) ||
        options.sameAs?.(previous) === true)
        ? previous
        : undefined,
    queryFn: fetch,
    queryKey: [...key, seq],
    ...(options.retry === undefined ? {} : { retry: options.retry }),
    staleTime: options.staleTime ?? Number.POSITIVE_INFINITY,
  });
}

export { useSeqQuery };
