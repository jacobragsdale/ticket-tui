/* The Items page's keys and choices: the TUI's j and k, / to search and r (the panel keeps Escape and o); choosing an item for the panel
 * (which replaces the history entry) and opening its page; and the selection x builds, which actions act on. */

import { useShortcut } from "@basis/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { useSyncNow } from "#api/client.ts";
import type { RowOutput } from "#api/client.ts";
import { useStepKeys } from "#board/walk.ts";

function useItemKeys(
  rows: readonly RowOutput[],
  selected: number | undefined,
  input: { readonly current: HTMLInputElement | null },
): void {
  const navigate = useNavigate({ from: "/items" });
  const sync = useSyncNow();
  useStepKeys(
    rows.map((row) => row.id),
    selected,
    (id) => {
      navigate({ replace: true, search: (before) => ({ ...before, sel: id }) }).catch(reportError);
    },
  );
  useShortcut("/", "Search", () => {
    input.current?.focus();
  });
  useShortcut("r", "Sync now", () => {
    sync.mutate();
  });
}

/** Choosing an item puts it in the panel; opening it goes to its page. */
function useItemNavigation(): {
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
  readonly close: () => void;
} {
  const navigate = useNavigate({ from: "/items" });
  return {
    close: () => {
      navigate({ search: (before) => ({ ...before, sel: undefined }) }).catch(reportError);
    },
    choose: (id) => {
      navigate({ replace: true, search: (before) => ({ ...before, sel: id }) }).catch(reportError);
    },
    open: (id) => {
      navigate({ params: { id: String(id) }, to: "/items/$id" }).catch(reportError);
    },
  };
}

/** The work items an action acts on: the selection, or the chosen item when nothing is selected. */
function targetsOf(
  selection: ReadonlySet<number>,
  chosen: number | undefined,
  byId: ReadonlyMap<number, RowOutput>,
): readonly RowOutput[] {
  const chosenOnly = chosen === undefined ? [] : [chosen];
  const ids = selection.size > 0 ? [...selection] : chosenOnly;
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
}

/** The selection `x` builds, for an action on many items at once: only the rows the query still matches, so a ticked
 * row a new query hid is neither counted nor edited. */
function useSelection(
  chosen: number | undefined,
  rows: readonly RowOutput[],
): {
  readonly selection: ReadonlySet<number>;
  readonly toggle: (id: number) => void;
  readonly clear: () => void;
} {
  const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
  const toggle = (id: number): void => {
    setSelection((before) => {
      const next = new Set(before);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };
  const clear = (): void => {
    setSelection(new Set());
  };
  useShortcut("x", "Select the item", () => {
    if (chosen !== undefined) {
      toggle(chosen);
    }
  });
  useShortcut("mod+a", "Clear the selection", clear);
  const matched = new Set(rows.map((row) => row.id));
  return { clear, selection: new Set([...selection].filter((id) => matched.has(id))), toggle };
}

export { targetsOf, useItemKeys, useItemNavigation, useSelection };
