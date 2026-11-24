/* The commands a page offers in the shell's palette: a page registers its own while it is shown, and the shell's root
 * reads them, since AppShell takes the palette's commands at the root and a page sits below it. */

import type { PaletteCommand } from "@basis/ui";
import { useEffect, useSyncExternalStore } from "react";

/** What the palette lists: each command's run calls the newest action given for it, so the list itself changes only
 * when its commands do, and the shell is not drawn again on every render of the page. */
let latest: readonly PaletteCommand[] = [];
let current: readonly PaletteCommand[] = [];
let signature = "";
const listeners = new Set<() => void>();

function publish(commands: readonly PaletteCommand[]): void {
  latest = commands;
  const next = commands.map((command) => `${command.id}\u0000${command.label}`).join("\u0001");
  if (next === signature) {
    return;
  }
  signature = next;
  current = commands.map((command) => ({
    ...command,
    run: () => {
      latest.find((entry) => entry.id === command.id)?.run();
    },
  }));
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

/** The commands the shown page offers. */
function usePageCommands(): readonly PaletteCommand[] {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => current,
  );
}

/** Offers `commands` in the palette while the calling page is shown. */
function useOfferCommands(commands: readonly PaletteCommand[]): void {
  useEffect(() => {
    publish(commands);
    return () => {
      publish([]);
    };
  }, [commands]);
}

export { useOfferCommands, usePageCommands };
