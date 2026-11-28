/* The board's rows, kept current: the snapshot once, then every two seconds the rows that changed since, merged into
 * the snapshot in the query cache, so every page reads one copy. A server that has forgotten the sequence number the
 * page holds, after a restart, says `reset`, and the page reads the snapshot again. Each notice the server raises, an
 * edit refused or a pull failed, becomes one toast. */

import { toast } from "@basis/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import {
  getChanges,
  getGetItemQueryKey,
  getGetSnapshotQueryKey,
  useGetSnapshot,
} from "#api/client.ts";
import type { ChangesOutput, RowOutput, SnapshotOutput } from "#api/client.ts";

/** How often the page asks what changed, in milliseconds. */
const pollEvery = 2000;

/** The newest notice already shown, so each is shown once. */
let shownNotice = 0;

function merged(snapshot: SnapshotOutput, changes: ChangesOutput): SnapshotOutput {
  const rows = new Map(snapshot.rows.map((row) => [row.id, row]));
  for (const id of changes.removed) {
    rows.delete(id);
  }
  for (const row of changes.rows) {
    rows.set(row.id, row);
  }
  return { ...snapshot, rows: [...rows.values()], seq: changes.seq, sync: changes.sync };
}

function announce(client: QueryClient, changes: ChangesOutput): void {
  for (const notice of changes.notices) {
    if (notice.seq > shownNotice) {
      shownNotice = notice.seq;
      // A comment or an edit landed or was refused: what the item's details show may have changed with it.
      if (notice.item !== null) {
        client.invalidateQueries({ queryKey: getGetItemQueryKey(notice.item) }).catch(reportError);
      }
      toast.add({
        title: notice.text,
        type: notice.kind === "error" ? "destructive" : notice.kind,
      });
    }
  }
}

/** Folds one answer into the snapshot in the cache, or has the snapshot read again when the server says so. */
async function apply(
  client: QueryClient,
  current: { readonly data: SnapshotOutput },
  changes: ChangesOutput,
): Promise<void> {
  const key = getGetSnapshotQueryKey();
  if (changes.reset) {
    await client.invalidateQueries({ queryKey: key });
  } else if (changes.seq !== current.data.seq || changes.sync.state !== current.data.sync.state) {
    client.setQueryData(key, { ...current, data: merged(current.data, changes) });
  }
}

async function poll(client: QueryClient): Promise<ChangesOutput | null> {
  const current = client.getQueryData<{ data: SnapshotOutput }>(getGetSnapshotQueryKey());
  if (current === undefined) {
    return null;
  }
  const answer = await getChanges({ since: current.data.seq });
  announce(client, answer.data);
  await apply(client, current, answer.data);
  return answer.data;
}

interface Board {
  readonly snapshot: SnapshotOutput | undefined;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly error: unknown;
  readonly refetch: () => void;
}

/** The snapshot, kept current, and its rows by id. */
function useBoard(): Board {
  const client = useQueryClient();
  const snapshot = useGetSnapshot({
    query: { refetchOnWindowFocus: false, staleTime: Number.POSITIVE_INFINITY },
  });
  useQuery({
    enabled: snapshot.data !== undefined,
    queryFn: async () => poll(client),
    queryKey: ["board-changes"],
    refetchInterval: pollEvery,
    refetchIntervalInBackground: true,
  });
  const data = snapshot.data?.data;
  return {
    byId: new Map((data?.rows ?? []).map((row) => [row.id, row])),
    error: snapshot.error,
    refetch: () => {
      snapshot.refetch().catch(reportError);
    },
    snapshot: data,
  };
}

/** The snapshot as the cache holds it now, read without subscribing: for the small parts drawn hundreds of times on a
 * page, a link or an age meter, which need a slow-moving fact of it (the sprints' dates, the age history) and must not
 * each keep a query of their own. `undefined` before the first snapshot lands. */
function useSnapshotNow(): SnapshotOutput | undefined {
  return useQueryClient().getQueryData<{ data: SnapshotOutput }>(getGetSnapshotQueryKey())?.data;
}

/** Working days in progress past which work is stuck: the 85th percentile of finished work's cycle time, or five days
 * while there is too little history, as the server decides `stuck`. */
const fixedStuckAfter = 5;

function stuckAfterOf(snapshot: SnapshotOutput | undefined): number {
  return snapshot?.ageHistory.percentiles?.[2] ?? fixedStuckAfter;
}

export { stuckAfterOf, useBoard, useSnapshotNow, type Board };
