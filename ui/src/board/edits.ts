/* The board's writes, as the page makes them. A field edit's answer is the row as the server now holds it, which goes
 * straight into the snapshot in the cache, so every list and board shows it before Azure DevOps has answered; a
 * refusal arrives later as a notice and the row going back. Every edit answers with what undoes it, kept on a stack of
 * the last twenty, as the TUI's `u` keeps them; an undo is one more edit, and is not itself undone. A comment and a new
 * work item are not optimistic: they land as a notice and a changed row. */

import { toast } from "@basis/ui";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import {
  commentOnItem,
  createItem,
  editItem,
  editItems,
  getGetSnapshotQueryKey,
  startItem,
} from "#api/client.ts";
import type {
  CreateBody,
  EditResultOutput,
  Field,
  SnapshotOutput,
  UndoOutput,
} from "#api/client.ts";

/** The fields' names in a notification, as the TUI words them. */
const fieldLabels: Readonly<Record<Field, string>> = {
  acceptanceCriteria: "Acceptance criteria",
  area: "Area",
  assignee: "Assignee",
  description: "Description",
  iteration: "Iteration",
  priority: "Priority",
  state: "State",
  tags: "Tags",
  title: "Title",
};

const undoKept = 20;
const undoStack: (readonly UndoOutput[])[] = [];

/** Keeps what undoes an edit, and hands back the entry kept, which its toast's Undo takes back by name. */
function remember(undo: readonly UndoOutput[]): readonly UndoOutput[] | undefined {
  if (undo.length === 0) {
    return undefined;
  }
  const entry = [...undo];
  undoStack.push(entry);
  undoStack.splice(0, Math.max(0, undoStack.length - undoKept));
  return entry;
}

/** Takes an entry off the stack: the one named, if it is still there, or else the last. */
function take(entry: readonly UndoOutput[] | undefined): readonly UndoOutput[] | undefined {
  if (entry === undefined) {
    return undoStack.pop();
  }
  const at = undoStack.indexOf(entry);
  return at === -1 ? undefined : undoStack.splice(at, 1)[0];
}

/** Folds the rows an edit answered with into the snapshot in the cache. */
function fold(client: QueryClient, result: EditResultOutput): void {
  const key = getGetSnapshotQueryKey();
  const current = client.getQueryData<{ data: SnapshotOutput }>(key);
  if (current === undefined) {
    return;
  }
  const changed = new Map(result.rows.map((row) => [row.id, row]));
  client.setQueryData(key, {
    ...current,
    data: { ...current.data, rows: current.data.rows.map((row) => changed.get(row.id) ?? row) },
  });
}

/** A work item's revision as the cache holds it now. A toast's Undo is a closure from the render that raised it, so
 * the revision that render knew is the one before the edit it undoes, which the server would refuse as stale. */
function currentRevision(client: QueryClient, id: number): number | undefined {
  const current = client.getQueryData<{ data: SnapshotOutput }>(getGetSnapshotQueryKey());
  return current?.data.rows.find((row) => row.id === id)?.rev;
}

/** The work items an edit or an action is on, in words: `#12`, or `3 work items`. */
function subjectOf(ids: readonly number[]): string {
  return ids.length === 1 ? `#${String(ids[0])}` : `${String(ids.length)} work items`;
}

function said(field: Field, value: string | null, ids: readonly number[]): string {
  return `Updated ${subjectOf(ids)} · ${fieldLabels[field]} → ${value === null || value === "" ? "none" : value}`;
}

/** Copies a branch name where the browser allows it (a secure page: localhost, not a plain-HTTP address on the
 * tailnet; a focused one, with leave to write), and says it either way, the name in the toast to select by hand. */
async function copied(branch: string): Promise<void> {
  // A plain-HTTP page has no clipboard.
  const clipboard = globalThis.isSecureContext ? navigator.clipboard : undefined;
  try {
    if (clipboard !== undefined) {
      await clipboard.writeText(branch);
      toast.add({ title: `Started · copied ${branch}` });
      return;
    }
  } catch {
    // The browser refused the write; the item has started all the same.
  }
  toast.add({ title: `Started · branch ${branch}` });
}

interface Edits {
  /** Sets one field on the work items, one or many. */
  readonly edit: (ids: readonly number[], field: Field, value: string | null) => Promise<void>;
  /** Takes the last edit back. */
  readonly undo: () => Promise<void>;
  readonly comment: (id: number, text: string) => Promise<void>;
  readonly create: (body: CreateBody) => Promise<void>;
  /** Assigns one item to me, moves it to in progress, and copies its branch name. */
  readonly start: (id: number) => Promise<void>;
}

function useEdits(revisionOf: (id: number) => number | undefined): Edits {
  const client = useQueryClient();
  const send = async (
    ids: readonly number[],
    field: Field,
    value: string | null,
  ): Promise<readonly UndoOutput[]> => {
    const [only] = ids;
    const answer =
      ids.length === 1 && only !== undefined
        ? await editItem(only, {
            field,
            rev: currentRevision(client, only) ?? revisionOf(only) ?? 0,
            value,
          })
        : await editItems({ field, ids: [...ids], value });
    fold(client, answer.data);
    return answer.data.undo;
  };
  /** Takes back the edit named (a toast's own), or the last one; one that fails to send stays to be tried again. */
  const undo = async (named?: readonly UndoOutput[]): Promise<void> => {
    const last = take(named);
    if (last === undefined) {
      toast.add({ title: named === undefined ? "Nothing to undo" : "Already undone" });
      return;
    }
    try {
      // Each item's undo goes through the same path and the same revision test as any edit.
      await Promise.all(last.map(async (entry) => send([entry.id], entry.field, entry.value)));
    } catch (error) {
      undoStack.push(last);
      throw error;
    }
    const items = subjectOf(last.map((entry) => entry.id));
    toast.add({ title: `Undid ${fieldLabels[last[0]?.field ?? "state"]} on ${items}` });
  };
  return {
    comment: async (id, text) => {
      await commentOnItem(id, { text });
      toast.add({ title: `Posting comment on #${String(id)}…` });
    },
    create: async (body) => {
      await createItem(body);
      toast.add({ title: `Creating "${body.title}"…` });
    },
    start: async (id) => {
      const answer = await startItem(id);
      fold(client, answer.data);
      remember(answer.data.undo);
      await copied(answer.data.branch);
    },
    edit: async (ids, field, value) => {
      const back = remember(await send(ids, field, value));
      if (back !== undefined) {
        toast.add({
          actionProps: {
            children: "Undo",
            onClick: () => {
              undo(back).catch(reportError);
            },
          },
          title: said(field, value, ids),
        });
      }
    },
    undo: async () => undo(),
  };
}

export { fieldLabels, subjectOf, useEdits, type Edits };
