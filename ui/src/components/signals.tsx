/* A work item's signals as a card and a table row show them: its age as a small meter against the stuck threshold,
 * the quiet days, the sprints it has been carried through, blocked and untouched, its children's progress, and a bar
 * of rows by workflow column. Each says its meaning in words, in its title and to a screen reader, as well as by its
 * mark and colour, and takes the warning tone only past its threshold. The numbers come from the server; nothing here
 * decides what they mean. */

import {
  Badge,
  ClockIcon,
  OctagonXIcon,
  RefreshCwIcon,
  TriangleExclamationPointIcon,
} from "@basis/ui";
import type { ReactElement } from "react";

import type { RowOutput } from "#api/client.ts";
import { quietFrom, shareOf } from "#board/rows.ts";
import { stuckAfterOf, useSnapshotNow } from "#board/store.ts";

/** The fill of each age band: under the 50th percentile, to the 70th, to the 85th, past it. */
const ageFills = [
  "h-full w-(--fill) rounded-full bg-muted-foreground",
  "h-full w-(--fill) rounded-full bg-foreground",
  "h-full w-(--fill) rounded-full bg-warning",
  "h-full w-(--fill) rounded-full bg-destructive",
] as const;

const ageFigures = [
  "w-7 text-muted-foreground tabular-nums",
  "w-7 text-foreground tabular-nums",
  "w-7 text-warning tabular-nums",
  "w-7 text-destructive tabular-nums",
] as const;

const lastBand = 3;

/** How long work has been in progress: a short track filled to its age against the stuck threshold, coloured by its
 * band, and the working days. Nothing for work not started. */
function AgeMeter({ row }: { readonly row: RowOutput }): ReactElement | null {
  const stuckAfter = stuckAfterOf(useSnapshotNow());
  if (row.age === null) {
    return null;
  }
  const band = Math.min(Math.max(row.ageBand, 0), lastBand);
  const words = `In progress ${String(row.age)} working days${row.stuck ? ", stuck" : ""}`;
  return (
    <span className="inline-flex items-center gap-1.5" title={words}>
      <span aria-hidden className="flex h-1.5 w-8 shrink-0 overflow-hidden rounded-full bg-border">
        <span
          className={ageFills[band]}
          style={{ "--fill": shareOf(Math.max(row.age, 1), stuckAfter) }}
        />
      </span>
      <span aria-hidden className={ageFigures[band]}>
        {row.age}d
      </span>
      <span className="sr-only">{words}</span>
    </span>
  );
}

/** Working days with nothing meaningful on work in progress, from two; the warning tone from the quiet threshold. */
function Quiet({
  row,
  label = false,
}: {
  readonly row: RowOutput;
  /** Whether "quiet" is written before the days, where no column header says it, as on a card. */
  readonly label?: boolean;
}): ReactElement | null {
  if (row.quiet === null || row.quiet < 2 || row.age === null) {
    return null;
  }
  const words = `Quiet ${String(row.quiet)} working days: nothing meaningful has happened on it`;
  return (
    <span
      className={
        row.quiet >= quietFrom
          ? "inline-flex items-center gap-1 text-warning tabular-nums"
          : "inline-flex items-center gap-1 text-muted-foreground tabular-nums"
      }
      title={words}
    >
      <ClockIcon className="size-3.5 shrink-0" />
      <span aria-hidden>
        {label ? "quiet " : ""}
        {row.quiet}d
      </span>
      <span className="sr-only">{words}</span>
    </span>
  );
}

/** Carried twice or more is the forgotten-work signal for sprints. */
const carriedFrom = 2;

/** The past sprints work has been carried through; the warning tone from two. */
function Carried({ row }: { readonly row: RowOutput }): ReactElement | null {
  if (row.carried === 0) {
    return null;
  }
  const words = `Carried through ${String(row.carried)} past sprint${row.carried === 1 ? "" : "s"}`;
  return (
    <span
      className={
        row.carried >= carriedFrom
          ? "inline-flex items-center gap-1 text-warning tabular-nums"
          : "inline-flex items-center gap-1 text-muted-foreground tabular-nums"
      }
      title={words}
    >
      <RefreshCwIcon className="size-3.5 shrink-0" />
      <span aria-hidden>{row.carried}</span>
      <span className="sr-only">{words}</span>
    </span>
  );
}

/** Blocked work: a pill, since it is an exception. */
function Blocked({ row }: { readonly row: RowOutput }): ReactElement | null {
  return row.blocked ? (
    <Badge variant="destructive" title="Blocked: tagged as blocked">
      <OctagonXIcon data-icon="inline-start" />
      Blocked
    </Badge>
  ) : null;
}

/** Work assigned and never touched since. */
function Untouched({ row }: { readonly row: RowOutput }): ReactElement | null {
  return row.untouched ? (
    <span
      className="inline-flex items-center gap-1 text-warning"
      title="Untouched: assigned, and nothing has happened on it since"
    >
      <TriangleExclamationPointIcon className="size-3.5 shrink-0" />
      untouched
    </span>
  ) : null;
}

/** Children done out of all: a tiny bar and `3/5`. Nothing for work with no children. */
function ChildrenProgress({
  done,
  total,
}: {
  readonly done: number;
  readonly total: number;
}): ReactElement | null {
  if (total === 0) {
    return null;
  }
  const words = `${String(done)} of ${String(total)} children done`;
  return (
    <span className="inline-flex items-center gap-1.5" title={words}>
      <span aria-hidden className="flex h-1 w-6 shrink-0 overflow-hidden rounded-full bg-border">
        <span className="h-full w-(--fill) bg-success" style={{ "--fill": shareOf(done, total) }} />
      </span>
      <span aria-hidden className="text-muted-foreground tabular-nums">
        {done}/{total}
      </span>
      <span className="sr-only">{words}</span>
    </span>
  );
}

/** Each workflow column's colour in a proportional bar. */
const segmentLooks = {
  doing: "h-full w-(--fill) bg-info",
  done: "h-full w-(--fill) bg-success",
  review: "h-full w-(--fill) bg-primary",
  todo: "h-full w-(--fill) bg-muted-foreground",
} as const;

interface Segment {
  readonly key: keyof typeof segmentLooks;
  readonly label: string;
  readonly count: number;
}

const barLooks = {
  full: "flex h-1.5 w-full overflow-hidden rounded-full bg-border",
  short: "flex h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-border",
} as const;

/** Rows by workflow column as one thin bar, each column's share in its colour, its counts in words in its title and
 * for a screen reader. */
function SegmentBar({
  parts,
  label,
  width = "full",
}: {
  readonly parts: readonly Segment[];
  /** What the bar counts, before its parts in its words, as "5 open". */
  readonly label: string;
  /** `full` fills its line; `short` is a fixed five steps, as at a group's end. */
  readonly width?: keyof typeof barLooks;
}): ReactElement {
  const total = parts.reduce((sum, part) => sum + part.count, 0);
  const words = `${label}: ${parts.map((part) => `${part.label} ${String(part.count)}`).join(", ")}`;
  return (
    <span className={barLooks[width]} title={words}>
      <span className="sr-only">{words}</span>
      {parts.map((part) =>
        part.count === 0 ? null : (
          <span
            key={part.key}
            aria-hidden
            className={segmentLooks[part.key]}
            style={{ "--fill": shareOf(part.count, total) }}
          />
        ),
      )}
    </span>
  );
}

export { AgeMeter, Blocked, Carried, ChildrenProgress, Quiet, SegmentBar, Untouched, type Segment };
