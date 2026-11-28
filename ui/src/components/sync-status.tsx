/* How the sync is going, as the TUI's status bar says it, and a button to pull now. The status is a quiet dot and
 * words: "Synced 12 sec. ago", "Syncing…", "Sync failed", "Sync paused" while Azure DevOps holds the board off,
 * "Following another sync" while another ticket-tui pulls, or "Offline". Only a failure or a pause takes a colour
 * that asks for a look. The shell's header shows both on every page, through HeaderSync. */

import { Button, cn, RefreshCwIcon } from "@basis/ui";
import { relativeTime } from "@basis/ui/dates";
import { useEffect, useState } from "react";
import type { ReactElement } from "react";

import { useSyncNow } from "#api/client.ts";
import type { SyncStatusOutput } from "#api/client.ts";
import { useBoard } from "#board/store.ts";

const words = {
  demo: "Demo: writes stay here",
  failed: "Sync failed",
  follower: "Following another sync",
  idle: "Synced",
  offline: "Offline",
  paused: "Sync paused",
  syncing: "Syncing…",
} as const;

/** Each state's dot: green synced, blue syncing, red failed, amber paused or demo, grey otherwise. */
const dots = {
  demo: "size-2 shrink-0 rounded-full bg-warning",
  failed: "size-2 shrink-0 rounded-full bg-destructive",
  follower: "size-2 shrink-0 rounded-full bg-control-off",
  idle: "size-2 shrink-0 rounded-full bg-success",
  offline: "size-2 shrink-0 rounded-full border border-control-off",
  paused: "size-2 shrink-0 rounded-full bg-warning",
  syncing: "size-2 shrink-0 rounded-full bg-info",
} as const;

/** Each state's words' colour: quiet, but a failure or a pause asks for a look. */
const looks = {
  demo: "text-muted-foreground",
  failed: "text-destructive",
  follower: "text-muted-foreground",
  idle: "text-muted-foreground",
  offline: "text-muted-foreground",
  paused: "text-warning",
  syncing: "text-muted-foreground",
} as const;

/** How often "12 sec. ago" is worked out again, in milliseconds. */
const tick = 15_000;

/** Now, moved on every `tick` while `live`, so a relative time stays true without the page drawing again. */
function useNow(live: boolean): Temporal.Instant {
  const [now, setNow] = useState(() => Temporal.Now.instant());
  useEffect(() => {
    const timer = live
      ? setInterval(() => {
          setNow(Temporal.Now.instant());
        }, tick)
      : undefined;
    return () => {
      clearInterval(timer);
    };
  }, [live]);
  return now;
}

/** The status's words: `Synced 12 sec. ago`, or the state's own. */
function statusText(sync: SyncStatusOutput, now: Temporal.Instant): string {
  if (sync.state !== "idle" || sync.lastSyncedAt === null) {
    return words[sync.state];
  }
  return `${words.idle} ${relativeTime(Temporal.Instant.from(sync.lastSyncedAt), { now })}`;
}

/** The sync's state as a dot and words; `compact` keeps the words for assistive technology alone on a narrow screen. */
function SyncStatus({
  sync,
  compact = false,
}: {
  readonly sync: SyncStatusOutput;
  readonly compact?: boolean;
}): ReactElement {
  const now = useNow(sync.state === "idle" && sync.lastSyncedAt !== null);
  const text = statusText(sync, now);
  return (
    <span
      title={sync.message ?? text}
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-xs whitespace-nowrap",
        looks[sync.state],
      )}
    >
      <span aria-hidden className={dots[sync.state]} />
      <span className={compact ? "sr-only md:not-sr-only" : undefined}>{text}</span>
    </span>
  );
}

/** The button that pulls from Azure DevOps now. */
function SyncNow(): ReactElement {
  const sync = useSyncNow();
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Sync now"
      title="Sync now"
      disabled={sync.isPending}
      onClick={() => {
        sync.mutate();
      }}
    >
      <RefreshCwIcon />
    </Button>
  );
}

/** The header's sync: the status of the board's snapshot and the button, on every page. */
function HeaderSync(): ReactElement | null {
  const sync = useBoard().snapshot?.sync;
  if (sync === undefined) {
    return null;
  }
  return (
    <span className="flex items-center gap-1">
      <SyncStatus sync={sync} compact />
      <SyncNow />
    </span>
  );
}

export { HeaderSync, SyncNow, SyncStatus };
