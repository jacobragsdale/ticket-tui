/* The current sprint, for the header's chip: asked only when the snapshot holds a current iteration, since the server
 * answers 404 when there is none. It is the same read as the Sprint page's with no path, so the two share one request. */

import { useSprintAnswer } from "#board/sprint.ts";
import type { SprintOutput } from "#api/client.ts";
import { useBoard } from "#board/store.ts";

/** The current sprint, `null` when there is none, `undefined` until it is known. */
function useCurrentSprint(): SprintOutput | null | undefined {
  const { snapshot } = useBoard();
  const current = snapshot?.iterations.some((iteration) => iteration.bucket === "current") ?? false;
  const answer = useSprintAnswer(undefined, snapshot?.seq, current);
  if (!current) {
    return null;
  }
  return answer.done ? (answer.sprint ?? null) : undefined;
}

export { useCurrentSprint };
