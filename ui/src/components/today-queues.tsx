/* Today's two queues as calm cards, and New to me: each item assigned to me since I last marked it seen, its type, its
 * id and title (opening the peek panel), who assigned it and when, and a quiet check to mark it seen, or all of them at
 * once (Needs me is in today-needs.tsx). An empty queue is one all-clear line rather than an empty card. */

import {
  Button,
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
  CheckIcon,
  CircleCheckIcon,
} from "@basis/ui";
import type { ReactElement, ReactNode } from "react";

import type { NewToMeOutput, RowOutput, TodayOutput } from "#api/client.ts";
import { useMark } from "#board/queues.ts";
import { TypeIcon } from "#components/chips.tsx";
import { ItemLink, PersonLink, RelativeTime } from "#components/links.tsx";

/** A queue with nothing in it: one line, its heading and the all-clear, still the place the tiles scroll to. */
function AllClear({
  id,
  title,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section
      id={id}
      tabIndex={-1}
      aria-label={title}
      className="flex min-h-10 items-center gap-2 rounded-lg border border-dashed border-border px-3 text-sm text-muted-foreground outline-none"
    >
      <span className="flex shrink-0 text-success">
        <CircleCheckIcon className="size-4" aria-hidden />
      </span>
      <span className="font-medium text-foreground">{title}</span>
      <span>{children}</span>
    </section>
  );
}

function QueueCard({
  id,
  title,
  count,
  action,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly count: number;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section id={id} tabIndex={-1} aria-label={title} className="flex min-w-0 outline-none">
      <Card size="sm" className="w-full">
        <CardHeader>
          <CardTitle>
            <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {title}
            </span>{" "}
            <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
          </CardTitle>
          {action === undefined ? null : <CardAction>{action}</CardAction>}
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col divide-y divide-border">{children}</ul>
        </CardContent>
      </Card>
    </section>
  );
}

function NewEntry({
  entry,
  row,
  onChoose,
  onSeen,
}: {
  readonly entry: NewToMeOutput;
  readonly row: RowOutput | undefined;
  readonly onChoose: (id: number) => void;
  readonly onSeen: () => void;
}): ReactElement {
  return (
    <li className="flex items-start gap-2 py-2 text-sm">
      <span className="flex h-6 shrink-0 items-center">
        <TypeIcon type={row?.type ?? ""} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="flex min-w-0 items-center gap-2">
          <ItemLink id={entry.id} onChoose={onChoose} />
          <ItemLink id={entry.id} onChoose={onChoose}>
            {row?.title ?? `Work item ${String(entry.id)}`}
          </ItemLink>
        </span>
        <span className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
          {entry.assignedBy === null ? (
            "assigned"
          ) : (
            <>
              assigned by <PersonLink name={entry.assignedBy} avatar={false} />
            </>
          )}
          <span aria-hidden>·</span>
          <RelativeTime value={entry.assignedAt} />
        </span>
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Mark ${String(entry.id)} seen`}
        title="Seen: move it down into its section"
        onClick={onSeen}
      >
        <CheckIcon />
      </Button>
    </li>
  );
}

function NewToMe({
  today,
  byId,
  onChoose,
}: {
  readonly today: TodayOutput | undefined;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly onChoose: (id: number) => void;
}): ReactElement {
  const mark = useMark();
  const entries = today?.newToMe ?? [];
  const seen = (id: number): void => {
    mark({ kind: "seen", subject: String(id) });
  };
  if (entries.length === 0) {
    return (
      <AllClear id="new-to-me" title="New to me">
        nothing new assigned to you.
      </AllClear>
    );
  }
  return (
    <QueueCard
      id="new-to-me"
      title="New to me"
      count={entries.length}
      action={
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            for (const entry of entries) {
              seen(entry.id);
            }
          }}
        >
          Mark all seen
        </Button>
      }
    >
      {entries.map((entry) => (
        <NewEntry
          key={entry.id}
          entry={entry}
          row={byId.get(entry.id)}
          onChoose={onChoose}
          onSeen={() => {
            seen(entry.id);
          }}
        />
      ))}
    </QueueCard>
  );
}

export { AllClear, NewToMe, QueueCard };
