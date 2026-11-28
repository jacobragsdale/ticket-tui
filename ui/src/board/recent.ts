/* The work items opened lately, newest first: an item counts as opened when its page shows or a page peeks at it. The
 * sidebar's Recent and the jump dialog's empty box list them. They live in this browser's localStorage, so they
 * survive a reload; where storage is refused, as in a private window or a test, they last as long as the page. */

import { useSyncExternalStore } from "react";

/** The key the list is stored under. */
const storageKey = "ticket-tui.recent";
/** How many are kept: more than the sidebar shows, so the jump dialog has a few more. */
const kept = 12;

let recent: readonly number[] | null = null;
const listeners = new Set<() => void>();

function stored(): readonly number[] {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(raw)
      ? raw.filter((id): id is number => Number.isInteger(id) && id > 0).slice(0, kept)
      : [];
  } catch {
    return [];
  }
}

function current(): readonly number[] {
  recent ??= stored();
  return recent;
}

/** Notes that work item `id` was opened, moving it to the front. */
function noteRecent(id: number): void {
  const before = current();
  if (before[0] === id) {
    return;
  }
  recent = [id, ...before.filter((entry) => entry !== id)].slice(0, kept);
  try {
    globalThis.localStorage.setItem(storageKey, JSON.stringify(recent));
  } catch {
    // Storage refused, as in a private window: the list lasts as long as the page.
  }
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The ids of the work items opened lately, newest first. */
function useRecent(): readonly number[] {
  return useSyncExternalStore(subscribe, current, current);
}

export { noteRecent, useRecent };
