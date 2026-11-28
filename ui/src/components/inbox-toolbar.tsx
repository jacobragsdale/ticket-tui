/* The Inbox's filters, in the address: unread rows or all, and rows with a change of one kind (a second click
 * clears it); "Mark all read"; and the keys, behind a quiet help button rather than a line of text. */

import {
  Button,
  CheckIcon,
  InfoIcon,
  Kbd,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@basis/ui";
import { useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { InboxRowOutput } from "#api/client.ts";
import { changeKindLabels, changeKindOf, changeKinds, kindCounts } from "#board/inbox-changes.ts";
import type { InboxFilter } from "#board/inbox-changes.ts";
import { useMarkAllRead } from "#board/inbox.ts";

const keys: readonly (readonly [string, string])[] = [
  ["j k", "next, previous"],
  ["Shift E", "done until its next change"],
  ["Shift H", "snooze to the next working morning"],
  ["Shift M", "mute until assigned to me"],
];

function KeysHelp(): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Keys" />}>
        <InfoIcon />
      </TooltipTrigger>
      <TooltipContent>
        <ul className="flex flex-col gap-1 proportional-nums">
          {keys.map(([key, does]) => (
            <li key={key} className="flex items-center gap-2">
              <Kbd>{key}</Kbd> {does}
            </li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}

function InboxToolbar({
  rows,
  shown,
  filter,
}: {
  readonly rows: readonly InboxRowOutput[];
  /** The rows the filters leave, which "Mark all read" marks. */
  readonly shown: readonly InboxRowOutput[];
  readonly filter: InboxFilter;
}): ReactElement {
  const navigate = useNavigate({ from: "/inbox" });
  const markAll = useMarkAllRead();
  const unread = rows.filter((row) => row.unread).length;
  const counts = kindCounts(rows, filter.unread);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <ToggleGroup
        aria-label="Show"
        variant="outline"
        size="sm"
        value={[filter.unread ? "unread" : "all"]}
        onValueChange={(value) => {
          navigate({
            search: (before) => ({ ...before, show: value[0] === "unread" ? "unread" : undefined }),
          }).catch(reportError);
        }}
      >
        <ToggleGroupItem value="unread">
          Unread <span className="text-muted-foreground tabular-nums">{unread}</span>
        </ToggleGroupItem>
        <ToggleGroupItem value="all">
          All <span className="text-muted-foreground tabular-nums">{rows.length}</span>
        </ToggleGroupItem>
      </ToggleGroup>
      <div className="max-w-full overflow-x-auto">
        <ToggleGroup
          aria-label="Kind of change"
          variant="outline"
          size="sm"
          value={filter.kind === undefined ? [] : [filter.kind]}
          onValueChange={(value) => {
            navigate({ search: (before) => ({ ...before, kind: changeKindOf(value[0]) }) }).catch(
              reportError,
            );
          }}
        >
          {changeKinds.map((kind) => (
            <ToggleGroupItem key={kind} value={kind}>
              {changeKindLabels[kind]}{" "}
              <span className="text-muted-foreground tabular-nums">{counts[kind]}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <span className="ml-auto flex items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          disabled={!shown.some((row) => row.unread)}
          onClick={() => {
            markAll(shown);
          }}
        >
          <CheckIcon data-icon="inline-start" />
          Mark all read
        </Button>
        <KeysHelp />
      </span>
    </div>
  );
}

export { InboxToolbar };
