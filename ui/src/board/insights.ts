/* The team's flow and the week's digest, as the server works them out: asked again whenever the rows change. */

import { useQuery } from "@tanstack/react-query";

import { getDigest, getInsights } from "#api/client.ts";
import type { DigestOutput, InsightsOutput } from "#api/client.ts";

function useInsights(seq: number | undefined, enabled: boolean): InsightsOutput | undefined {
  const answer = useQuery({
    enabled: enabled && seq !== undefined,
    queryFn: async () => {
      const response = await getInsights();
      return response.data;
    },
    queryKey: ["insights", seq],
    staleTime: Number.POSITIVE_INFINITY,
  });
  return answer.data;
}

function useDigest(seq: number | undefined, enabled: boolean): DigestOutput | undefined {
  const answer = useQuery({
    enabled: enabled && seq !== undefined,
    queryFn: async () => {
      const response = await getDigest();
      return response.data;
    },
    queryKey: ["digest", seq],
    staleTime: Number.POSITIVE_INFINITY,
  });
  return answer.data;
}

/** The Items address that lists these ids. */
function itemsHref(ids: readonly number[]): string {
  return `/items?query=${encodeURIComponent(`id:${ids.join(",")}`)}`;
}

export { itemsHref, useDigest, useInsights };
