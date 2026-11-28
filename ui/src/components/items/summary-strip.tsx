/* The summary strip: small panels over the rows the filter matched, by stage and by priority, by assignee, the age of
 * the work in progress against the team's percentile bands, and the remaining hours by sprint when any are estimated.
 * Every mark narrows the filter to what it counts: a link to Items with its tokens added (or its rows' ids, where its
 * tokens would widen the query), so Back undoes it. Loaded
 * only when the strip is first turned on. */

import type { ReactElement, ReactNode } from "react";

import type { ChipOutput, RowOutput, SnapshotOutput } from "#api/client.ts";
import { keyLabel, noValue } from "#board/items-pivot.ts";
import { keyNarrowing, narrowed } from "#board/narrowing.ts";
import type { PivotField } from "#board/items-pivot.ts";
import { ageBuckets, ageCap, ageQuery, tally, topOf } from "#board/items-summary.ts";
import { PersonLink, SprintLink } from "#components/links.tsx";
import { useQueryTarget } from "#components/items/go.ts";
import { BarList } from "#components/viz/bar-list.tsx";
import type { BarRow } from "#components/viz/bar-list.tsx";
import { Histogram } from "#components/viz/histogram.tsx";
import { Legend } from "#components/viz/legend.tsx";
import { SegmentBar } from "#components/viz/segment-bar.tsx";
import { stageTones } from "#components/viz/tones.ts";
import type { MarkTarget, Tone } from "#components/viz/tones.ts";

/** A stage key's tone; an unknown key, as removed work's, is neutral. */
function stageOf(key: string): Tone {
  return Object.entries(stageTones).find(([stage]) => stage === key)?.[1] ?? "neutral";
}

/** How many people or sprints show before the rest gather as "others". */
const topShown = 6;

const percentileNames = ["P50", "P70", "P85"] as const;

/** The page's query, and its chips, which say what fields it filters. */
interface Filter {
  readonly query: string;
  readonly chips: readonly ChipOutput[];
}

/** What a mark of `field`'s `key` opens. */
function useNarrow(
  filter: Filter,
  rows: readonly RowOutput[],
): (field: PivotField, key: string) => MarkTarget {
  const target = useQueryTarget();
  return (field, key) =>
    target(narrowed(filter.query, filter.chips, keyNarrowing(field, key, rows)));
}

function Heading({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
      {children}
    </h2>
  );
}

function Panel({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section className="flex min-w-0 flex-1 basis-72 flex-col gap-2 rounded-md border border-border p-3">
      <Heading>{title}</Heading>
      {children}
    </section>
  );
}

interface PanelProps {
  readonly rows: readonly RowOutput[];
  readonly narrow: (field: PivotField, key: string) => MarkTarget;
}

function StagePanel({ rows, narrow }: PanelProps): ReactElement {
  const segments = tally(rows, "stage").map((entry) => ({
    key: entry.key,
    label: keyLabel("stage", entry.key),
    target: narrow("stage", entry.key),
    tone: stageOf(entry.key),
    value: entry.count,
  }));
  // The bar is a picture, since a thin segment is too narrow to hit; the legend's entries open each stage's rows.
  const picture = segments.map((segment) => ({
    key: segment.key,
    label: segment.label,
    tone: segment.tone,
    value: segment.value,
  }));
  return (
    <Panel title="By stage">
      <SegmentBar label="Matched items by stage" legend={false} segments={picture} />
      <Legend items={segments} />
      <Heading>By priority</Heading>
      <BarList
        label="Matched items by priority"
        rows={tally(rows, "priority").map((entry) => ({
          key: entry.key,
          label: keyLabel("priority", entry.key),
          target: narrow("priority", entry.key),
          tone: entry.key === "1" ? "warning" : "chart-1",
          value: entry.count,
        }))}
      />
    </Panel>
  );
}

function PeoplePanel({ rows, narrow }: PanelProps): ReactElement {
  const people = topOf(tally(rows, "assignee"), topShown);
  const shown: readonly BarRow[] = people.shown.map((entry) => ({
    key: entry.key,
    label: <PersonLink name={entry.key === noValue ? null : entry.key} avatar={false} />,
    name: keyLabel("assignee", entry.key),
    target: narrow("assignee", entry.key),
    value: entry.count,
  }));
  const others: readonly BarRow[] =
    people.others === undefined
      ? []
      : [{ key: "others", label: "Others", tone: "neutral", value: people.others.count }];
  return (
    <Panel title="By assignee">
      <BarList label="Matched items by assignee" rows={[...shown, ...others]} />
    </Panel>
  );
}

function AgePanel({
  rows,
  filter,
  percentiles,
}: {
  readonly rows: readonly RowOutput[];
  readonly filter: Filter;
  readonly percentiles: readonly number[];
}): ReactElement {
  const target = useQueryTarget();
  /** A bar's rows, `from` to `to` working days old, both counted; the last bar has no end. */
  const narrow = (from: number, to: number | undefined): MarkTarget =>
    target(
      narrowed(filter.query, filter.chips, {
        fields: ["age"],
        ids: rows.flatMap((row) =>
          row.age !== null && row.age >= from && (to === undefined || row.age <= to)
            ? [row.id]
            : [],
        ),
        tokens: ageQuery(from, to),
      }),
    );
  return (
    <Panel title="Age of work in progress">
      <Histogram
        className="h-36"
        label="Work in progress by age in working days"
        buckets={ageBuckets(rows)}
        bucketUnit="d"
        unit="items"
        markers={percentiles.slice(0, percentileNames.length).map((value, index) => ({
          label: percentileNames[index] ?? "",
          value,
        }))}
        target={(from, to) => narrow(from, to === undefined || to >= ageCap ? undefined : to)}
      />
    </Panel>
  );
}

function HoursPanel({ rows, narrow }: PanelProps): ReactElement | null {
  const sprints = topOf(tally(rows, "sprint"), topShown, "hours");
  if (sprints.shown.length === 0) {
    return null;
  }
  return (
    <Panel title="Remaining hours by sprint">
      <BarList
        label="Remaining hours by sprint"
        unit="h"
        rows={sprints.shown.map((entry) => ({
          key: entry.key,
          label: <SprintLink path={entry.key} />,
          name: keyLabel("sprint", entry.key),
          target: narrow("sprint", entry.key),
          value: entry.hours,
        }))}
      />
    </Panel>
  );
}

function SummaryStrip({
  rows,
  filter,
  snapshot,
}: {
  readonly rows: readonly RowOutput[];
  readonly filter: Filter;
  readonly snapshot: SnapshotOutput;
}): ReactElement {
  const narrow = useNarrow(filter, rows);
  return (
    <section aria-label="Summary" className="flex flex-wrap gap-3">
      <StagePanel rows={rows} narrow={narrow} />
      <PeoplePanel rows={rows} narrow={narrow} />
      {rows.some((row) => row.age !== null) ? (
        <AgePanel rows={rows} filter={filter} percentiles={snapshot.ageHistory.percentiles ?? []} />
      ) : null}
      <HoursPanel rows={rows} narrow={narrow} />
    </section>
  );
}

export { SummaryStrip };
