/* How the item has moved, as pictures: a bar of the time it spent in each state, one part per visit, with the working
 * days since it started and the visits listed under it; its age against the team's finished work while it is in
 * progress; and a strip of the last sixty days, one cell a day, so the quiet stretches show. */

import { defaultZone } from "@basis/ui";
import type { ReactElement } from "react";

import type { ItemDetailOutput, RowOutput } from "#api/client.ts";
import { stuckAfterOf, useSnapshotNow } from "#board/store.ts";
import { StateChip } from "#components/chips.tsx";
import { visits, workingDaysSinceStart } from "#components/detail-model.ts";
import type { StateVisit } from "#components/detail-model.ts";
import { Quiet } from "#components/signals.tsx";
import { DayStrip } from "#components/viz/day-strip.tsx";
import { Meter } from "#components/viz/meter.tsx";
import { shortDay } from "#components/viz/scale.ts";
import { SegmentBar } from "#components/viz/segment-bar.tsx";
import type { Tone } from "#components/viz/tones.ts";

/** Each category's tone in the bar: to do grey, in progress blue, resolved and done green. */
const categoryTones: Readonly<Record<RowOutput["category"], Tone>> = {
  Completed: "success",
  InProgress: "info",
  Proposed: "neutral",
  Removed: "muted",
  Resolved: "chart-3",
  Unknown: "neutral",
};

function dayOfInstant(value: string): Temporal.PlainDate {
  return Temporal.Instant.from(value).toZonedDateTimeISO(defaultZone).toPlainDate();
}

function daysWord(days: number): string {
  return `${String(days)} working day${days === 1 ? "" : "s"}`;
}

/** The working days since the start in words, as the item stands: done in them, removed after them, or still going. */
function sinceWords(ended: StateVisit["category"] | undefined, since: number): string {
  if (ended === "Completed") {
    return `done in ${daysWord(since)}`;
  }
  return ended === "Removed"
    ? `removed after ${daysWord(since)}`
    : `${daysWord(since)} since the start`;
}

/** A visit's span in words: "12 Nov → 20 Nov", or "since 12 Nov" for the state it is in now. */
function spanOf(visit: StateVisit): string {
  const from = shortDay(dayOfInstant(visit.from));
  return visit.to === null ? `since ${from}` : `${from} → ${shortDay(dayOfInstant(visit.to))}`;
}

function TimeInState({ detail }: { readonly detail: ItemDetailOutput }): ReactElement {
  const parts = visits(detail.transitions);
  const since = workingDaysSinceStart(detail.transitions);
  const ended = parts.at(-1)?.category;
  if (parts.length === 0) {
    return <p className="text-xs text-muted-foreground">No state history yet.</p>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
        <span className="text-muted-foreground">Time in each state</span>
        {since === null ? (
          <span className="ml-auto text-muted-foreground">not started</span>
        ) : (
          <span className="ml-auto tabular-nums">{sinceWords(ended, since)}</span>
        )}
      </div>
      <SegmentBar
        label={`Time in each state of ${String(detail.row.id)}`}
        legend={false}
        unit="working days"
        segments={parts.map((part) => ({
          key: part.key,
          label: `${part.state} · ${spanOf(part)}`,
          tone: categoryTones[part.category],
          value: part.days,
        }))}
      />
      <ol className="flex flex-col text-xs">
        {parts.map((part) => (
          <li key={part.key} className="flex min-h-5 items-center gap-2">
            <span className="min-w-0 flex-1">
              <StateChip state={part.state} category={part.category} />
            </span>
            <span className="text-muted-foreground">{spanOf(part)}</span>
            <span className="w-12 text-right tabular-nums">{part.days}d</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Ordinal words for the percentile bands the server sends: the 50th, 70th and 85th. */
const bandNames = ["50th", "70th", "85th"] as const;

/** Its age against the stuck threshold, the team's 85th percentile of cycle time, while it is in progress. */
function Age({ row }: { readonly row: RowOutput }): ReactElement | null {
  const snapshot = useSnapshotNow();
  if (row.age === null || row.category === "Completed" || row.category === "Removed") {
    return null;
  }
  const stuckAfter = stuckAfterOf(snapshot);
  const percentiles = snapshot?.ageHistory.percentiles ?? null;
  const bands =
    percentiles === null
      ? `too little finished work for percentiles; stuck after ${String(stuckAfter)} days`
      : percentiles
          .map((days, index) => `${bandNames[index] ?? ""} percentile ${String(days)}d`)
          .join(", ");
  return (
    <div className="flex min-w-0 flex-col gap-1" title={`Team's cycle time: ${bands}`}>
      <div className="flex items-baseline gap-2 text-xs">
        <span className="text-muted-foreground">Age against the team&apos;s history</span>
        <span className={row.stuck ? "ml-auto text-warning" : "ml-auto text-muted-foreground"}>
          {row.stuck ? "stuck" : `stuck after ${String(stuckAfter)}d`}
        </span>
      </div>
      <Meter
        value={row.age}
        limit={stuckAfter}
        unit="d"
        label={`${String(row.id)} in progress, working days against the stuck threshold (${bands})`}
        mark={{
          label: percentiles === null ? "Stuck after" : "Stuck after (85th percentile)",
          value: stuckAfter,
        }}
        over={row.ageBand >= 3 ? "destructive" : "warning"}
      />
    </div>
  );
}

/** A day as the server writes it, `2026-11-24`; anything else is left out rather than drawn. */
const isoDay = /^\d{4}-\d{2}-\d{2}$/u;

/** Calendar days the activity strip covers, today included. */
const activityDays = 60;

function Activity({ detail }: { readonly detail: ItemDetailOutput }): ReactElement {
  const today = Temporal.Now.plainDateISO(defaultZone);
  const from = today.subtract({ days: activityDays - 1 });
  const busy = detail.activity.reduce((sum, day) => sum + day.events, 0);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-baseline gap-2 text-xs">
        <span className="text-muted-foreground">Activity, last 60 days</span>
        <span className="ml-auto flex items-center gap-2">
          <Quiet row={detail.row} label />
          {busy === 0 ? <span className="text-muted-foreground">nothing</span> : null}
        </span>
      </div>
      <DayStrip
        from={from.toString()}
        to={today.toString()}
        label={`Activity on ${String(detail.row.id)}`}
        days={detail.activity.flatMap((day) =>
          isoDay.test(day.date) ? [{ count: day.events, date: day.date }] : [],
        )}
      />
    </div>
  );
}

function DetailFlow({ detail }: { readonly detail: ItemDetailOutput }): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <TimeInState detail={detail} />
      <Age row={detail.row} />
      <Activity detail={detail} />
    </div>
  );
}

export { DetailFlow };
