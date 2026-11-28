/* Whether the jump dialog is open: the header's button, the palette's command and its key open it, and the dialog
 * reads it, and the shell loads the dialog's code the first time it opens. Kept apart from the search, which loads only when the dialog first opens. */

import { useSyncExternalStore } from "react";

let open = false;
/** Whether it has opened at all, so its code, loaded the first time, stays mounted after. */
let opened = false;
const listeners = new Set<() => void>();

function setJumpOpen(next: boolean): void {
  if (next !== open) {
    open = next;
    opened ||= next;
    for (const listener of listeners) {
      listener();
    }
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Opens the jump dialog, from the header's button, the palette or its key. */
function openJump(): void {
  setJumpOpen(true);
}

/** Whether the jump dialog is open. */
function useJumpOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => open,
  );
}

/** Whether the jump dialog has opened since the page loaded. */
function useJumpOpened(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => opened,
    () => opened,
  );
}

export { openJump, setJumpOpen, useJumpOpen, useJumpOpened };
