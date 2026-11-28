/* Whether the screen is wide enough for the peek panel to sit beside the list, as it does from the `md` breakpoint;
 * on a phone it covers the page. Attention and Inbox choose their first row by themselves only on a wide screen, so a
 * phone opens on the list rather than under a panel; below it, Team stacks a board per person under their header and
 * a person's page shows their work as a list. */

import { useSyncExternalStore } from "react";

/** The `md` breakpoint, where the peek panel moves beside the list. */
const wideQuery = "(min-width: 48rem)";

function media(): MediaQueryList | undefined {
  return typeof matchMedia === "function" ? matchMedia(wideQuery) : undefined;
}

function subscribe(changed: () => void): () => void {
  const list = media();
  list?.addEventListener("change", changed);
  return () => {
    list?.removeEventListener("change", changed);
  };
}

/** Whether the panel sits beside the list; true where the screen cannot be asked. */
function useWide(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => media()?.matches ?? true,
    () => true,
  );
}

export { useWide };
