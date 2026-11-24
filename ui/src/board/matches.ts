/* Which rows a query matches, asked of the server, whose Rust reads the grammar the TUI and the CLI read, so a query
 * means the same everywhere and the page holds no second copy of it. The answer is cached by the query and the rows'
 * sequence number, so a change to the rows asks again, and the last answer stays on screen until the next arrives. */

import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { queryItems } from "#api/client.ts";
import type { QueryResultOutput } from "#api/client.ts";

interface Matches {
  readonly result: QueryResultOutput | undefined;
  readonly error: unknown;
  readonly pending: boolean;
}

function useMatches(
  query: string,
  showFinished: boolean,
  seq: number | undefined,
  highlights: readonly string[] = [],
): Matches {
  const matched = useQuery({
    enabled: seq !== undefined,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const answer = await queryItems({ highlights: [...highlights], query, showFinished });
      return answer.data;
    },
    queryKey: ["matches", query, showFinished, seq, highlights.join("\u0000")],
    staleTime: Number.POSITIVE_INFINITY,
  });
  return { error: matched.error, pending: matched.isFetching, result: matched.data };
}

export { useMatches, type Matches };
