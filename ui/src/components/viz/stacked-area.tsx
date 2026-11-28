/* A cumulative flow: bands stacked over dates, the first series at the bottom, with the same quiet axes as LineChart
 * and a legend listed top band first, as the bands read. Each day is a column-wide hit target whose title gives every
 * band's value that day and which, given a target, opens what it counts. Size it with a height class, such as
 * `h-56`. */

import { cn } from "@basis/ui";
import type { NumberFormat } from "@basis/ui";
import type { ReactElement } from "react";

import { Plot } from "#components/viz/axis.tsx";
import { dateAxis } from "#components/viz/dates.ts";
import { labelsFit, targetsFit, usePlotWidth } from "#components/viz/fit.ts";
import { Legend } from "#components/viz/legend.tsx";
import { Mark } from "#components/viz/mark.tsx";
import {
  dayOf,
  fraction,
  niceMax,
  niceTicks,
  percent,
  shortDay,
  stacked,
  stackedMax,
} from "#components/viz/scale.ts";
import { listed } from "#components/viz/text.ts";
import { TonePath } from "#components/viz/swatch.tsx";
import { chosen, seriesTone } from "#components/viz/tones.ts";
import type { MarkTarget, Tone } from "#components/viz/tones.ts";

interface AreaSeries {
  readonly key: string;
  readonly label: string;
  readonly tone?: Tone | undefined;
  /** One value per date, in the dates' order. */
  readonly values: readonly number[];
}

interface Words {
  readonly series: readonly AreaSeries[];
  readonly format: NumberFormat | undefined;
  readonly unit: string | undefined;
}

/** A day's words: `24 Nov: To do 31, Doing 10, Done 16`, top band first. */
function dayText(dates: readonly string[], index: number, { series, format, unit }: Words): string {
  const entries = series
    .map((entry) => ({ label: entry.label, value: entry.values[index] ?? 0 }))
    .toReversed();
  return `${shortDay(dayOf(dates[index] ?? ""))}: ${listed(entries, format, unit)}`;
}

/** The chart's words: its label, then its first and last day. */
function areaName(label: string, dates: readonly string[], words: Words): string {
  if (dates.length === 0) {
    return `${label}: none`;
  }
  return `${label}: ${dayText(dates, 0, words)}; ${dayText(dates, dates.length - 1, words)}`;
}

/** Each band's SVG path on a 100-by-100 box, y up: along its top, then back along its base. */
function bandPaths(
  xs: readonly number[],
  series: readonly AreaSeries[],
  top: number,
): readonly string[] {
  const y = (value: number): string => String(100 - fraction(value, top) * 100);
  return stacked(series.map((entry) => entry.values)).map((band) => {
    const upper = band.map((point, at) => `${String(xs[at] ?? 0)} ${y(point.top)}`);
    const lower = band.map((point, at) => `${String(xs[at] ?? 0)} ${y(point.base)}`).toReversed();
    return `M${[...upper, ...lower].join(" L")} Z`;
  });
}

function StackedArea({
  dates,
  series,
  label,
  targets,
  unit,
  format,
  className,
}: {
  /** The days, in order, as ISO dates or date-times. */
  readonly dates: readonly string[];
  /** The bands, bottom first. */
  readonly series: readonly AreaSeries[];
  /** What the chart shows, for the accessible name: "Sprint 24 cumulative flow". */
  readonly label: string;
  /** What choosing each day opens, in the dates' order. */
  readonly targets?: readonly (MarkTarget | undefined)[] | undefined;
  readonly unit?: string | undefined;
  readonly format?: NumberFormat | undefined;
  /** Its height, such as `h-56`, and its placement. */
  readonly className?: string | undefined;
}): ReactElement {
  const [plotRef, plotWidth] = usePlotWidth<HTMLDivElement>();
  const axis = dateAxis(dates);
  const whole = format?.decimals === undefined || format.decimals === 0;
  const largest = stackedMax(series.map((entry) => entry.values));
  const top = niceMax(largest, undefined, whole);
  const words: Words = { format, series, unit };
  const paths = bandPaths(
    dates.map((date) => axis.at(date) * 100),
    series,
    top,
  );
  const width = dates.length > 1 ? 1 / (dates.length - 1) : 1;
  return (
    <div
      role={(targets ?? []).some((target) => chosen(target)) ? "group" : "img"}
      aria-label={areaName(label, dates, words)}
      className={cn("flex min-h-32 w-full min-w-0 flex-col gap-2", className)}
    >
      <Plot
        ticks={niceTicks(largest, undefined, whole)}
        top={top}
        format={format}
        unit={unit}
        plotRef={plotRef}
        className="min-h-0 flex-1"
        labels={axis.labels(labelsFit(plotWidth))}
      >
        <svg
          aria-hidden
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
        >
          {series.map((entry, index) => (
            <TonePath
              key={entry.key}
              path={paths[index] ?? ""}
              tone={entry.tone ?? seriesTone(index)}
              area
            />
          ))}
        </svg>
        {dates.map((date, index) => (
          <span
            key={date}
            className="absolute inset-y-0 left-(--x) flex w-(--w) min-w-2 -translate-x-1/2"
            style={{ "--w": percent(width), "--x": percent(axis.at(date)) }}
          >
            <Mark
              target={targetsFit(plotWidth, dates.length) ? targets?.[index] : undefined}
              title={dayText(dates, index, words)}
              className="group flex h-full w-full justify-center"
            >
              <span className="h-full w-px bg-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
            </Mark>
          </span>
        ))}
      </Plot>
      <Legend
        items={series
          .map((entry, index) => ({
            key: entry.key,
            label: entry.label,
            tone: entry.tone ?? seriesTone(index),
          }))
          .toReversed()}
      />
    </div>
  );
}

export { StackedArea, type AreaSeries };
