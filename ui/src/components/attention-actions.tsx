/* An Attention line's actions: Ack and Snooze as icon buttons with tooltips naming their keys, Snooze offering its
 * durations; Bring back for a line snoozed or acknowledged. Snooze also comes as a word, for a row that shows it so. */

import {
  Button,
  CheckIcon,
  ClockIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Kbd,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Undo2Icon,
} from "@basis/ui";
import type { ReactElement } from "react";

import type { AttentionEntryOutput } from "#api/client.ts";
import type { Line } from "#board/attention.ts";
import { useMark, workingDaysFromNow } from "#board/queues.ts";

/** Working days the snooze menu offers, beside "until something happens". */
const snoozeDays = { day: 1, few: 3, week: 5 } as const;

/** An icon button's tooltip: its name and its key. */
function Tip({ name, keys }: { readonly name: string; readonly keys?: string }): ReactElement {
  return (
    <TooltipContent>
      <span className="flex items-center gap-2 proportional-nums">
        {name}
        {keys === undefined ? null : <Kbd>{keys}</Kbd>}
      </span>
    </TooltipContent>
  );
}

function SnoozeMenu({
  entry,
  icon = false,
}: {
  readonly entry: AttentionEntryOutput;
  /** Whether the trigger is an icon button with a tooltip rather than a word. */
  readonly icon?: boolean;
}): ReactElement {
  const mark = useMark();
  const snooze = (until: string | null): void => {
    mark({ kind: "snooze", subject: entry.subject, until });
  };
  return (
    <DropdownMenu>
      {icon ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuTrigger
                render={<Button variant="ghost" size="icon-xs" aria-label="Snooze" />}
              />
            }
          >
            <ClockIcon />
          </TooltipTrigger>
          <Tip name="Snooze" keys="Shift H" />
        </Tooltip>
      ) : (
        <DropdownMenuTrigger render={<Button variant="outline" size="xs" />}>
          Snooze
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent align="end">
        <div className="contents proportional-nums">
          <DropdownMenuItem
            onClick={() => {
              snooze(null);
            }}
          >
            Until something happens
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              snooze(workingDaysFromNow(snoozeDays.day));
            }}
          >
            Tomorrow
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              snooze(workingDaysFromNow(snoozeDays.few));
            }}
          >
            3 working days
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => {
              snooze(workingDaysFromNow(snoozeDays.week));
            }}
          >
            A week
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Ack and Snooze for an open line, or Bring back for one snoozed or acknowledged. */
function LineActions({ line }: { readonly line: Line }): ReactElement | null {
  const mark = useMark();
  const [first] = line.entries;
  if (first === undefined) {
    return null;
  }
  if (!line.entries.every((entry) => entry.status === "open")) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={<Button variant="ghost" size="icon-xs" aria-label="Bring back" />}
          onClick={() => {
            for (const entry of line.entries) {
              mark(
                entry.status === "acked"
                  ? { clear: true, kind: "ack", reason: entry.reason, subject: entry.subject }
                  : { clear: true, kind: "snooze", subject: entry.subject },
              );
            }
          }}
        >
          <Undo2Icon />
        </TooltipTrigger>
        <Tip name="Bring back" />
      </Tooltip>
    );
  }
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={<Button variant="ghost" size="icon-xs" aria-label="Acknowledge" />}
          onClick={() => {
            for (const entry of line.entries) {
              mark({ kind: "ack", reason: entry.reason, subject: entry.subject });
            }
          }}
        >
          <CheckIcon />
        </TooltipTrigger>
        <Tip name="Acknowledge: hide for 3 working days" keys="Shift A" />
      </Tooltip>
      <SnoozeMenu entry={first} icon />
    </>
  );
}

export { LineActions, SnoozeMenu };
