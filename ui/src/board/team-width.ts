/* Whether the window is narrow, a phone's width, where Team stacks a board per person under their header so the
 * header stays in view as each board scrolls sideways. Read from the browser's media query and kept current. */

import { useSyncExternalStore } from "react";

/** Below Tailwind's `md`, as the peek panel covers the page. */
const narrowQuery = "(max-width: 767px)";

function subscribe(changed: () => void): () => void {
  const query = globalThis.matchMedia(narrowQuery);
  query.addEventListener("change", changed);
  return () => {
    query.removeEventListener("change", changed);
  };
}

function narrowNow(): boolean {
  return globalThis.matchMedia(narrowQuery).matches;
}

function useNarrow(): boolean {
  return useSyncExternalStore(subscribe, narrowNow, () => false);
}

export { useNarrow };
