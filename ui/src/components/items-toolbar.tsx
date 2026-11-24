/* The Items page's toolbar: the built-in views, the area switch, the layout, the grouping, how the sync is going,
 * and a button to pull now. Each control writes the page's search parameters, so the address is the view. */

import {
  Button,
  NativeSelect,
  NativeSelectOption,
  RefreshCwIcon,
  ToggleGroup,
  ToggleGroupItem,
} from "@basis/ui";
import { useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import { useSyncNow } from "#api/client.ts";
import type { SnapshotOutput, ViewOutput } from "#api/client.ts";
import { groupingLabels, groupings } from "#board/rows.ts";
import type { ItemsView } from "#board/search.ts";
import { DisplayOptions } from "#components/display-options.tsx";
import { SyncStatus } from "#components/sync-status.tsx";
import { ViewMenu } from "#components/view-menu.tsx";

function ItemsToolbar({
  snapshot,
  view,
  views,
}: {
  readonly snapshot: SnapshotOutput;
  readonly view: ItemsView;
  readonly views: readonly ViewOutput[];
}): ReactElement {
  const navigate = useNavigate({ from: "/items" });
  const sync = useSyncNow();
  const go = (
    search: (before: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>,
  ): void => {
    navigate({ search }).catch(reportError);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ViewMenu views={views} view={view} />
      <NativeSelect
        aria-label="Area"
        size="sm"
        value={view.area}
        onChange={(event) => {
          go((before) => ({ ...before, area: event.target.value }));
        }}
      >
        <NativeSelectOption value="">All areas</NativeSelectOption>
        {snapshot.areas.map((area) => (
          <NativeSelectOption key={area} value={area}>
            {area}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <ToggleGroup
        aria-label="Layout"
        variant="outline"
        size="sm"
        value={[view.layout]}
        onValueChange={(value) => {
          go((before) => ({ ...before, layout: value[0] === "board" ? "board" : undefined }));
        }}
      >
        <ToggleGroupItem value="list">List</ToggleGroupItem>
        <ToggleGroupItem value="board">Board</ToggleGroupItem>
      </ToggleGroup>
      <NativeSelect
        aria-label={view.layout === "board" ? "Lanes" : "Group"}
        size="sm"
        value={view.group}
        onChange={(event) => {
          go((before) => ({
            ...before,
            group: groupings.find((entry) => entry === event.target.value),
          }));
        }}
      >
        {groupings.map((grouping) => (
          <NativeSelectOption key={grouping} value={grouping}>
            {grouping === "none"
              ? groupingLabels.none
              : `By ${groupingLabels[grouping].toLowerCase()}`}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <DisplayOptions view={view} />
      <SyncStatus sync={snapshot.sync} />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Sync now"
        onClick={() => {
          sync.mutate();
        }}
      >
        <RefreshCwIcon />
      </Button>
    </div>
  );
}

export { ItemsToolbar };
