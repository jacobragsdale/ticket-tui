/* The dialog an action opens: the actions menu, a field's editor, or the new-item form, and what each does once it
 * is answered. */

import type { ReactElement } from "react";

import type { CreateBody, Field, RowOutput, SnapshotOutput } from "#api/client.ts";
import { ActionsMenu } from "#components/actions-menu.tsx";
import { CaptureDialog } from "#components/capture-dialog.tsx";
import { EditorDialog } from "#components/editor-dialog.tsx";

type Open =
  | { readonly kind: "edit"; readonly field: Field }
  | { readonly kind: "actions" }
  | { readonly kind: "capture"; readonly full: boolean; readonly parent: RowOutput | undefined }
  | undefined;

/** What the actions do, given what they act on. */
interface Doers {
  readonly edit: (ids: readonly number[], field: Field, value: string | null) => void;
  readonly openEditor: (field: Field) => void;
  readonly openActions: () => void;
  readonly assignToMe: () => void;
  readonly capture: (full: boolean, parent?: RowOutput) => void;
  readonly undo: () => void;
  readonly create: (body: CreateBody) => void;
  readonly comment: (id: number, text: string) => void;
  readonly start: () => void;
}

function ActionDialog({
  open,
  snapshot,
  targets,
  doers,
  close,
  reopen,
}: {
  readonly open: Open;
  readonly snapshot: SnapshotOutput | undefined;
  readonly targets: readonly RowOutput[];
  readonly doers: Doers;
  readonly close: () => void;
  readonly reopen: (next: Open) => void;
}): ReactElement | null {
  if (open === undefined || snapshot === undefined) {
    return null;
  }
  if (open.kind === "actions") {
    return (
      <ActionsMenu
        targets={targets}
        onClose={close}
        pick={(choice) => {
          if (choice === "me") {
            close();
            doers.assignToMe();
          } else if (choice === "start") {
            close();
            doers.start();
          } else if (choice === "child") {
            doers.capture(true, targets[0]);
          } else {
            reopen({ field: choice, kind: "edit" });
          }
        }}
      />
    );
  }
  if (open.kind === "capture") {
    return (
      <CaptureDialog
        snapshot={snapshot}
        full={open.full}
        parent={open.parent}
        onClose={close}
        onCreate={(body) => {
          close();
          doers.create(body);
        }}
      />
    );
  }
  return (
    <EditorDialog
      field={open.field}
      rows={targets}
      snapshot={snapshot}
      onClose={close}
      onPick={(value) => {
        close();
        doers.edit(
          targets.map((row) => row.id),
          open.field,
          value,
        );
      }}
    />
  );
}

export { ActionDialog, type Doers, type Open };
