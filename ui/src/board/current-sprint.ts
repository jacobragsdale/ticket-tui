/* The current sprint, for the header's chip: asked only when the snapshot holds a current iteration, since the server
 * answers 404 when there is none, and a 404 is read as "no sprint" rather than an error, so it raises no toast. The
 * Sprint page asks for its own, by path. */

import { isApiError } from "@basis/ui";

import { getSprint } from "#api/client.ts";
import type { SprintOutput } from "#api/client.ts";
import { useSeqQuery } from "#board/seq-query.ts";
import { useBoard } from "#board/store.ts";

const notFound = 404;

async function currentSprint(): Promise<SprintOutput | null> {
  try {
    const response = await getSprint({});
    return response.data;
  } catch (error) {
    if (isApiError(error) && error.status === notFound) {
      return null;
    }
    throw error;
  }
}

/** The current sprint, `null` when there is none, `undefined` until it is known. */
function useCurrentSprint(): SprintOutput | null | undefined {
  const { snapshot } = useBoard();
  const current = snapshot?.iterations.some((iteration) => iteration.bucket === "current") ?? false;
  const answer = useSeqQuery(["current-sprint"], snapshot?.seq, currentSprint, {
    enabled: current,
    retry: false,
  });
  return current ? answer.data : null;
}

export { useCurrentSprint };
