/* What can be done to the chosen work items, and the dialog that does it, shared by every page that lists them: the
 * field editors (`S` state, `a` assignee, and the rest through `e`, the actions menu), assign to me (`I`), quick
 * capture (`+`), a new item (`n`) or child (`N`), undo (`u`), and copy-branch-and-start (`B`: assign to me, move to
 * in progress, copy the branch name the TUI would use). Every action works on the selection when there is
 * one and on the chosen item otherwise, so `x` then `S` moves several at once. Each is also a palette command. */

import { PencilIcon, PlusIcon, useShortcut } from "@basis/ui";
import type { PaletteCommand } from "@basis/ui";
import { createElement, useState } from "react";
import type { ReactElement } from "react";

import type { Field, RowOutput, SnapshotOutput } from "#api/client.ts";
import { useOfferCommands } from "#board/commands.ts";
import { useEdits } from "#board/edits.ts";
import { ActionDialog } from "#components/action-dialog.tsx";
import type { Doers, Open } from "#components/action-dialog.tsx";

interface ItemActions {
  /** The dialog open now, to render on the page. */
  readonly dialog: ReactElement | null;
  readonly edit: (ids: readonly number[], field: Field, value: string | null) => void;
  readonly handleEditField: (field: Field) => void;
  readonly comment: (id: number, text: string) => void;
  /** Opens the new-item form with `parent` as the new item's parent, as `N` does on the chosen item. */
  readonly newChild: (parent: RowOutput) => void;
}

function report(promise: Promise<void>): void {
  promise.catch(reportError);
}

function useActionKeys(doers: Doers, targets: readonly RowOutput[]): void {
  useShortcut("shift+s", "Change state", () => {
    doers.openEditor("state");
  });
  useShortcut("a", "Change assignee", () => {
    doers.openEditor("assignee");
  });
  useShortcut("e", "Actions", doers.openActions);
  useShortcut("shift+i", "Assign to me", doers.assignToMe);
  useShortcut("shift+b", "Copy branch and start", doers.start);
  useShortcut("u", "Undo the last edit", doers.undo);
  useShortcut("+", "Quick capture", () => {
    doers.capture(false);
  });
  useShortcut("n", "New work item", () => {
    doers.capture(true);
  });
  useShortcut("shift+n", "New child", () => {
    if (targets.length === 1) {
      doers.capture(true, targets[0]);
    }
  });
}

function commandsOf(doers: Doers): readonly PaletteCommand[] {
  const field = (id: Field, label: string, shortcut?: string): PaletteCommand => ({
    group: "Edit",
    icon: PencilIcon,
    id,
    label,
    run: () => {
      doers.openEditor(id);
    },
    ...(shortcut === undefined ? {} : { shortcut }),
  });
  return [
    field("state", "Change state", "shift+s"),
    field("assignee", "Change assignee", "a"),
    field("title", "Edit title"),
    field("priority", "Edit priority"),
    field("tags", "Edit tags"),
    field("iteration", "Change iteration"),
    field("area", "Change area"),
    { group: "Edit", id: "me", label: "Assign to me", run: doers.assignToMe, shortcut: "shift+i" },
    { group: "Edit", id: "undo", label: "Undo the last edit", run: doers.undo, shortcut: "u" },
    {
      group: "Edit",
      id: "start",
      label: "Copy branch and start",
      run: doers.start,
      shortcut: "shift+b",
    },
    {
      group: "Create",
      icon: PlusIcon,
      id: "capture",
      label: "Quick capture",
      run: () => {
        doers.capture(false);
      },
      shortcut: "+",
    },
    {
      group: "Create",
      icon: PlusIcon,
      id: "new",
      label: "New work item",
      run: () => {
        doers.capture(true);
      },
      shortcut: "n",
    },
  ];
}

function useDoers(
  snapshot: SnapshotOutput | undefined,
  targets: readonly RowOutput[],
  setOpen: (open: Open) => void,
): Doers {
  const edits = useEdits((id) => snapshot?.rows.find((row) => row.id === id)?.rev);
  const edit = (ids: readonly number[], field: Field, value: string | null): void => {
    if (ids.length > 0) {
      report(edits.edit(ids, field, value));
    }
  };
  return {
    assignToMe: () => {
      edit(
        targets.map((row) => row.id),
        "assignee",
        snapshot?.me ?? null,
      );
    },
    capture: (full, parent) => {
      setOpen({ full, kind: "capture", parent });
    },
    comment: (id, text) => {
      report(edits.comment(id, text));
    },
    create: (body) => {
      report(edits.create(body));
    },
    edit,
    openActions: () => {
      if (targets.length > 0) {
        setOpen({ kind: "actions" });
      }
    },
    openEditor: (field) => {
      if (targets.length > 0) {
        setOpen({ field, kind: "edit" });
      }
    },
    start: () => {
      const [first] = targets;
      if (first !== undefined) {
        report(edits.start(first.id));
      }
    },
    undo: () => {
      report(edits.undo());
    },
  };
}

function useItemActions(
  snapshot: SnapshotOutput | undefined,
  targets: readonly RowOutput[],
): ItemActions {
  const [open, setOpen] = useState<Open>();
  const doers = useDoers(snapshot, targets, setOpen);
  useActionKeys(doers, targets);
  useOfferCommands(commandsOf(doers));
  return {
    dialog: createElement(ActionDialog, {
      close: () => {
        setOpen(undefined);
      },
      doers,
      open,
      reopen: setOpen,
      snapshot,
      targets,
    }),
    comment: doers.comment,
    edit: doers.edit,
    handleEditField: doers.openEditor,
    newChild: (parent) => {
      doers.capture(true, parent);
    },
  };
}

export { useItemActions, type ItemActions };
