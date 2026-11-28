/* The commands in the shell's palette: the shell's own, which go anywhere (the jump dialog on `t`, each person's page,
 * the current, next and previous sprint), and the page's, which a page registers while it is shown and the shell's
 * root reads, since AppShell takes the palette's commands at the root and a page sits below it. */

import { CalendarIcon, SearchIcon, UserIcon } from "@basis/ui";
import type { PaletteCommand } from "@basis/ui";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import { useCurrentSprint } from "#board/current-sprint.ts";
import { openJump } from "#board/jump-open.ts";
import { useBoard } from "#board/store.ts";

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

/** Offers `commands` in the palette while the calling page is shown. A page makes its list anew on each render, so it
 * is published on each, which changes nothing the shell reads unless a command came or went, and withdrawn once, when
 * the page goes. */
function useOfferCommands(commands: readonly PaletteCommand[]): void {
  useEffect(() => {
    publish(commands);
  });
  useEffect(
    () => () => {
      publish([]);
    },
    [],
  );
}

/** The key that opens the jump dialog: free on every page, and the TUI's nothing. */
const jumpKey = "t";

/** The shell's own commands: search or jump, go to each person, and go to the current, next and previous sprint. */
function useShellCommands(): readonly PaletteCommand[] {
  const navigate = useNavigate();
  const { snapshot } = useBoard();
  const sprint = useCurrentSprint();
  const roster = snapshot?.roster;
  const me = snapshot?.me ?? null;
  return useMemo(() => {
    const go = (to: Promise<void>): void => {
      to.catch(reportError);
    };
    const sprints = [
      { id: "current", label: "Go to the current sprint", path: sprint?.path },
      { id: "next", label: "Go to the next sprint", path: sprint?.next ?? undefined },
      { id: "previous", label: "Go to the previous sprint", path: sprint?.previous ?? undefined },
    ];
    return [
      {
        group: "Go to",
        icon: SearchIcon,
        id: "jump",
        keywords: ["find", "open", "item", "person", "sprint", "view"],
        label: "Search or jump to…",
        run: openJump,
        shortcut: jumpKey,
      },
      ...sprints.flatMap((entry) =>
        entry.path === undefined
          ? []
          : [
              {
                group: "Go to",
                icon: CalendarIcon,
                id: `sprint-${entry.id}`,
                keywords: ["sprint", "iteration"],
                label: entry.label,
                run: () => {
                  go(navigate({ search: { path: entry.path }, to: "/sprint" }));
                },
              },
            ],
      ),
      ...(roster ?? []).map((name) => ({
        group: "People",
        icon: UserIcon,
        id: `person-${name}`,
        keywords: ["person", "people", ...(name === me ? ["me"] : [])],
        label: `Go to ${name}`,
        run: () => {
          go(navigate({ params: { name }, to: "/people/$name" }));
        },
      })),
    ];
  }, [navigate, sprint, roster, me]);
}

export { useOfferCommands, usePageCommands, useShellCommands };
