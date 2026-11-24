/* How the sync is going, as the TUI's status bar says it: syncing, synced and how long ago, failed, paused while Azure
 * DevOps holds the board off, following another ticket-tui's pulls, or offline. */

import { Badge, DateTime } from "@basis/ui";
import type { ReactElement } from "react";

import type { SyncStatusOutput } from "#api/client.ts";

const words = {
  demo: "Demo: writes stay here",
  failed: "Sync failed",
  follower: "Following another sync",
  idle: "Synced",
  offline: "Offline",
  paused: "Sync paused",
  syncing: "Syncing…",
} as const;

const looks = {
  demo: "warning",
  failed: "destructive",
  follower: "outline",
  idle: "success",
  offline: "outline",
  paused: "warning",
  syncing: "info",
} as const;

function SyncStatus({ sync }: { readonly sync: SyncStatusOutput }): ReactElement {
  return (
    <Badge variant={looks[sync.state]} title={sync.message ?? undefined}>
      {words[sync.state]}
      {sync.state === "idle" && sync.lastSyncedAt !== null ? (
        <>
          {" "}
          <DateTime value={sync.lastSyncedAt} show="time" />
        </>
      ) : null}
    </Badge>
  );
}

export { SyncStatus };
