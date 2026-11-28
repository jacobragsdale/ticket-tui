/* Insights' four charts of the team's flow: throughput by week, cycle time as a histogram with its percentiles, the
 * cumulative flow of the last 30 working days, and the work in progress now by age against the same percentiles.
 * Every column and bar opens the items it counts on Items. */

import { ToggleGroup, ToggleGroupItem } from "@basis/ui";
import { useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { InsightsOutput, RowOutput } from "#api/client.ts";
import { ageIds, cycleIds, idsTarget } from "#board/insights.ts";
import { ageBuckets } from "#board/items-summary.ts";
import type { InsightsSearch } from "#board/page-search.ts";
import { InsightsPanel } from "#components/insights-panel.tsx";
import { ColumnChart } from "#components/viz/column-chart.tsx";
import { Histogram } from "#components/viz/histogram.tsx";
import type { HistogramMarker } from "#components/viz/histogram.tsx";
import { dayOf, shortDay } from "#components/viz/scale.ts";
import { StackedArea } from "#components/viz/stacked-area.tsx";

/** The percentiles as a histogram's markers: P50, P70 and P85, or none while history is thin. */
function percentileMarkers(insights: InsightsOutput): readonly HistogramMarker[] {
  const { cycleP50, cycleP70, cycleP85 } = insights;
  if (cycleP50 === null || cycleP70 === null || cycleP85 === null) {
    return [];
  }
  return [
    { label: "P50", value: cycleP50 },
    { label: "P70", value: cycleP70 },
    { label: "P85", value: cycleP85 },
  ];
}

function Throughput({
  insights,
  compare,
}: {
  readonly insights: InsightsOutput;
  readonly compare: InsightsSearch["compare"];
}): ReactElement {
  const navigate = useNavigate({ from: "/insights" });
  const created = compare === "created";
  const second = created
    ? { key: "created", label: "Created", tone: "neutral" as const }
    : { key: "started", label: "Started", tone: "neutral" as const };
  return (
    <InsightsPanel
      title="Throughput"
      note="Each week from Monday; the last is this week, still going. A week opens its items."
      control={
        <ToggleGroup
          aria-label="Beside finished"
          variant="outline"
          size="sm"
          value={[created ? "created" : "started"]}
          onValueChange={(value) => {
            // A change of what the chart shows is a step, as every page's filters are: Back undoes it.
            navigate({
              search: { compare: value[0] === "created" ? "created" : undefined },
            }).catch(reportError);
          }}
        >
          <ToggleGroupItem value="started">Started</ToggleGroupItem>
          <ToggleGroupItem value="created">Created</ToggleGroupItem>
        </ToggleGroup>
      }
    >
      <ColumnChart
        label={`Work finished and ${created ? "created" : "started"} each week`}
        className="h-52"
        series={[{ key: "finished", label: "Finished", tone: "chart-1" }, second]}
        columns={insights.throughput.map((week) => ({
          key: week.start,
          label: shortDay(dayOf(week.start)),
          target: idsTarget([
            ...week.finishedIds,
            ...(created ? week.createdIds : week.startedIds),
          ]),
          values: [week.finished, created ? week.created : week.started],
        }))}
      />
    </InsightsPanel>
  );
}

function CycleTime({ insights }: { readonly insights: InsightsOutput }): ReactElement {
  return (
    <InsightsPanel
      title="Cycle time"
      note={`Working days from first started to finished, over the ${String(insights.finishedCounted)} finished in the last half year.`}
    >
      <Histogram
        label="Finished work by cycle time in working days"
        className="h-52"
        buckets={insights.cycle.map((bucket) => ({ bucket: bucket.days, count: bucket.count }))}
        markers={percentileMarkers(insights)}
        bucketUnit="d"
        unit="items"
        target={(from, to) => idsTarget(cycleIds(insights.cycle, from, to))}
      />
    </InsightsPanel>
  );
}

function CumulativeFlow({ insights }: { readonly insights: InsightsOutput }): ReactElement {
  return (
    <InsightsPanel
      title="Cumulative flow"
      note="The team's work at the end of each of the last 30 working days. Done counts from the first day; a widening Doing band is work starting faster than it finishes."
    >
      <StackedArea
        label="Cumulative flow, the last 30 working days"
        className="h-52"
        dates={insights.flow.map((day) => day.date)}
        series={[
          {
            key: "done",
            label: "Done",
            tone: "success",
            values: insights.flow.map((day) => day.done),
          },
          {
            key: "doing",
            label: "Doing",
            tone: "info",
            values: insights.flow.map((day) => day.doing),
          },
          {
            key: "todo",
            label: "To do",
            tone: "neutral",
            values: insights.flow.map((day) => day.todo),
          },
        ]}
      />
    </InsightsPanel>
  );
}

function AgeNow({
  insights,
  rows,
}: {
  readonly insights: InsightsOutput;
  readonly rows: readonly RowOutput[];
}): ReactElement {
  return (
    <InsightsPanel
      title="Work in progress by age"
      note="Working days since each open item started, against how long finished work took: what sits past P85 is about to be stuck."
    >
      <Histogram
        label="Work in progress by age in working days"
        className="h-52"
        buckets={ageBuckets(rows)}
        markers={percentileMarkers(insights)}
        bucketUnit="d"
        unit="items"
        target={(from, to) => idsTarget(ageIds(rows, from, to))}
      />
    </InsightsPanel>
  );
}

export { AgeNow, CumulativeFlow, CycleTime, Throughput };
