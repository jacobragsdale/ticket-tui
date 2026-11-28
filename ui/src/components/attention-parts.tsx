/* One Attention entry as a line, its Ack and Snooze, and the folded lists of snoozed and acknowledged entries. */

import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@basis/ui";
import type { ReactElement } from "react";

import type { AttentionEntryOutput, RowOutput } from "#api/client.ts";
import { linesOf } from "#board/attention.ts";
import type { Line } from "#board/attention.ts";
import { useMark, workingDaysFromNow } from "#board/queues.ts";
import { AgeMeter } from "#components/signals.tsx";

/** Working days the snooze menu offers, beside "until something happens". */
const snoozeDays = { day: 1, few: 3, week: 5 } as const;

function SnoozeMenu({ entry }: { readonly entry: AttentionEntryOutput }): ReactElement {
  const mark = useMark();
  const snooze = (until: string | null): void => {
    mark({ kind: "snooze", subject: entry.subject, until });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="xs" />}>
        Snooze
      </DropdownMenuTrigger>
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

function EntryLine({
  line,
  row,
  chosen,
  choose,
}: {
  readonly line: Line;
  readonly row: RowOutput | undefined;
  readonly chosen: boolean;
  readonly choose: (line: Line) => void;
}): ReactElement | null {
  const mark = useMark();
  const [first] = line.entries;
  if (first === undefined) {
    return null;
  }
  const open = line.entries.every((entry) => entry.status === "open");
  return (
    <li className="flex items-center gap-2 text-sm">
      <button
        type="button"
        aria-pressed={chosen}
        className={
          chosen
            ? "flex min-w-0 flex-1 items-center gap-3 rounded-sm bg-selection px-2 py-1 text-left"
            : "flex min-w-0 flex-1 items-center gap-3 rounded-sm px-2 py-1 text-left hover:bg-muted"
        }
        onClick={() => {
          choose(line);
        }}
      >
        <span className="w-16 shrink-0 text-xs">
          {row === undefined ? null : <AgeMeter row={row} />}
        </span>
        <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">
          {first.item ?? "—"}
        </span>
        <span className="min-w-0 flex-1 truncate">{row?.title ?? first.person}</span>
        <span className="shrink-0 text-xs">
          {line.entries.map((entry) => entry.label).join(" · ")}
        </span>
      </button>
      {open ? (
        <>
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              for (const entry of line.entries) {
                mark({ kind: "ack", reason: entry.reason, subject: entry.subject });
              }
            }}
          >
            Ack
          </Button>
          <SnoozeMenu entry={first} />
        </>
      ) : (
        <Button
          variant="ghost"
          size="xs"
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
          Bring back
        </Button>
      )}
    </li>
  );
}

function Folded({
  title,
  entries,
  byId,
  choose,
}: {
  readonly title: string;
  readonly entries: readonly AttentionEntryOutput[];
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly choose: (line: Line) => void;
}): ReactElement | null {
  if (entries.length === 0) {
    return null;
  }
  return (
    <Collapsible>
      <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
        {title} ({entries.length})
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="flex flex-col">
          {linesOf(entries).map((line) => (
            <EntryLine
              key={line.key}
              line={line}
              row={
                line.entries[0]?.item === null ? undefined : byId.get(line.entries[0]?.item ?? 0)
              }
              chosen={false}
              choose={choose}
            />
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

export { EntryLine, Folded };
