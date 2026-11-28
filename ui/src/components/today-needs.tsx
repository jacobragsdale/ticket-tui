/* Today's Needs me: each pull request waiting on me, what it wants in an icon and plain words (a pill only for a
 * failed build or changes asked for), the pull request itself in Azure DevOps, its work items (opening the peek
 * panel), and how long it has waited; one all-clear line when nothing is waiting. */

import { Badge, CircleXIcon, ExternalLinkIcon, EyeIcon, PencilIcon } from "@basis/ui";
import type { ReactElement } from "react";

import type { NeedsMeOutput, TodayOutput } from "#api/client.ts";
import { ItemLink, RelativeTime } from "#components/links.tsx";
import { AllClear, QueueCard } from "#components/today-queues.tsx";

/** What a pull request wants of me: an icon and plain words, and whether it is an exception that earns a pill. */
const wants: Readonly<
  Record<
    NeedsMeOutput["kind"],
    { readonly icon: ReactElement; readonly words: string; readonly pill: boolean }
  >
> = {
  changes: {
    icon: (
      <span className="flex size-3.5 shrink-0 text-warning">
        <PencilIcon className="size-3.5" aria-hidden />
      </span>
    ),
    pill: true,
    words: "changes requested on yours",
  },
  failing: {
    icon: (
      <span className="flex size-3.5 shrink-0 text-destructive">
        <CircleXIcon className="size-3.5" aria-hidden />
      </span>
    ),
    pill: true,
    words: "build failed",
  },
  review: {
    icon: (
      <span className="flex size-3.5 shrink-0 text-muted-foreground">
        <EyeIcon className="size-3.5" aria-hidden />
      </span>
    ),
    pill: false,
    words: "wants your review",
  },
};

function NeedsEntry({
  entry,
  onChoose,
}: {
  readonly entry: NeedsMeOutput;
  readonly onChoose: (id: number) => void;
}): ReactElement {
  const want = wants[entry.kind];
  return (
    <li className="flex items-start gap-2 py-2 text-sm">
      <span className="flex h-6 shrink-0 items-center">{want.icon}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-2">
        <a
          href={entry.url}
          target="_blank"
          rel="noreferrer"
          title="Open the pull request in Azure DevOps"
          className="inline-flex min-h-6 max-w-full min-w-0 items-center gap-1.5 underline-offset-2 hover:underline"
        >
          <span className="shrink-0 text-muted-foreground tabular-nums">!{entry.pullRequest}</span>
          <span className="truncate">{entry.title}</span>
          <span className="flex size-3 shrink-0 text-muted-foreground">
            <ExternalLinkIcon className="size-3" aria-hidden />
          </span>
        </a>
        <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {want.pill ? (
            <Badge variant={entry.kind === "failing" ? "destructive" : "warning"}>
              {want.words}
            </Badge>
          ) : (
            <span>{want.words}</span>
          )}
          {entry.items.map((id) => (
            <ItemLink key={id} id={id} onChoose={onChoose} />
          ))}
          {entry.since === null ? null : (
            <>
              <span aria-hidden>·</span>
              <span>
                since <RelativeTime value={entry.since} />
              </span>
            </>
          )}
        </span>
      </span>
    </li>
  );
}

function NeedsMe({
  today,
  onChoose,
}: {
  readonly today: TodayOutput | undefined;
  readonly onChoose: (id: number) => void;
}): ReactElement {
  const entries = today?.needsMe ?? [];
  if (entries.length === 0) {
    return (
      <AllClear id="needs-me" title="Needs me">
        no pull request is waiting on you.
      </AllClear>
    );
  }
  return (
    <QueueCard id="needs-me" title="Needs me" count={entries.length}>
      {entries.map((entry) => (
        <NeedsEntry key={entry.pullRequest} entry={entry} onChoose={onChoose} />
      ))}
    </QueueCard>
  );
}

export { NeedsMe };
