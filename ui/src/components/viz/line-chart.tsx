/* One to three series over dates, such as a sprint's scope and done by day: 2px lines over a quiet grid, x labels at
 * steps that fit, the last point of each series named and valued at its end, an optional dashed ideal line and an
 * optional "today" marker. The lines are SVG stretched to the plot with strokes that keep their width; the points,
 * labels and marker are HTML, so they stay round and crisp, and each point carries its value in its title and, given
 * a target, opens what it counts. Size it with a height class, such as `h-56`. */

import { cn } from "@basis/ui";
import type { NumberFormat } from "@basis/ui";
import type { ReactElement } from "react";

import { Plot } from "#components/viz/axis.tsx";
import { dateAxis } from "#components/viz/dates.ts";
import type { DateAxis } from "#components/viz/dates.ts";
import { labelsFit, targetsFit, usePlotWidth } from "#components/viz/fit.ts";
import { Legend } from "#components/viz/legend.tsx";
import { Mark } from "#components/viz/mark.tsx";
import { belowEnds, datesOf, lineName, pathOf } from "#components/viz/line-parts.ts";
import { dayOf, fraction, niceMax, niceTicks, percent, shortDay } from "#components/viz/scale.ts";
import { amount } from "#components/viz/text.ts";
import { Swatch, TonePath } from "#components/viz/swatch.tsx";
import { chosen, seriesTone } from "#components/viz/tones.ts";
import type { Tone } from "#components/viz/tones.ts";
import type { IdealLine, LineSeries } from "#components/viz/line-parts.ts";

/** How far across the plot the Today marker's word moves to the line's left. */
const nearRightEdge = 0.85;

function Points({
  series,
  tone,
  axis,
  top,
  format,
  unit,
  below,
  live,
}: {
  readonly series: LineSeries;
  readonly tone: Tone;
  readonly axis: DateAxis;
  readonly top: number;
  readonly format: NumberFormat | undefined;
  readonly unit: string | undefined;
  readonly below: boolean;
  /** Whether points have room to be targets. */
  readonly live: boolean;
}): ReactElement {
  const lastIndex = series.points.length - 1;
  return (
    <>
      {series.points.map((point, index) => (
        <span
          key={point.date}
          className="absolute bottom-(--y) left-(--x) flex -translate-x-1/2 translate-y-1/2"
          style={{
            "--x": percent(axis.at(point.date)),
            "--y": percent(fraction(point.value, top)),
          }}
        >
          <Mark
            target={live ? point.target : undefined}
            title={`${series.label}, ${shortDay(dayOf(point.date))}: ${amount(point.value, format, unit)}`}
            className="group flex size-8 items-center justify-center rounded-full"
          >
            <Swatch
              tone={tone}
              className={
                index === lastIndex
                  ? "size-2 rounded-full ring-2 ring-card"
                  : "size-2 rounded-full opacity-0 ring-2 ring-card group-hover:opacity-100 group-focus-visible:opacity-100"
              }
            />
          </Mark>
        </span>
      ))}
      {lastIndex < 0 ? null : (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute bottom-(--y) left-(--x) -translate-x-full px-2 text-xs leading-none whitespace-nowrap",
            below ? "translate-y-full pt-1" : "pb-1",
          )}
          style={{
            "--x": percent(axis.at(series.points[lastIndex]?.date ?? "")),
            "--y": percent(fraction(series.points[lastIndex]?.value ?? 0, top)),
          }}
        >
          <span className="text-muted-foreground">{series.label} </span>
          <span className="font-medium tabular-nums">
            {amount(series.points[lastIndex]?.value ?? 0, format)}
          </span>
        </span>
      )}
    </>
  );
}

function LineChart({
  series,
  label,
  ideal,
  today,
  unit,
  format,
  className,
}: {
  /** One to three series, each in date order. */
  readonly series: readonly LineSeries[];
  /** What the chart shows, for the accessible name: "Sprint 24 burn-up". */
  readonly label: string;
  readonly ideal?: IdealLine | undefined;
  /** The day a vertical "Today" marker stands on, as an ISO date. */
  readonly today?: string | undefined;
  readonly unit?: string | undefined;
  readonly format?: NumberFormat | undefined;
  /** Its height, such as `h-56`, and its placement. */
  readonly className?: string | undefined;
}): ReactElement {
  const [plotRef, width] = usePlotWidth<HTMLDivElement>();
  const axis = dateAxis(datesOf(series, ideal, today));
  const largest = Math.max(
    0,
    ...series.flatMap((entry) => entry.points.map((point) => point.value)),
    ideal?.from.value ?? 0,
    ideal?.to.value ?? 0,
  );
  const whole = format?.decimals === undefined || format.decimals === 0;
  const top = niceMax(largest, undefined, whole);
  const interactive = series.some((entry) => entry.points.some((point) => chosen(point.target)));
  return (
    <div
      role={interactive ? "group" : "img"}
      aria-label={lineName(label, { ideal, series, today }, format, unit)}
      className={cn("flex min-h-32 w-full min-w-0 flex-col gap-2", className)}
    >
      <Plot
        ticks={niceTicks(largest, undefined, whole)}
        top={top}
        format={format}
        unit={unit}
        plotRef={plotRef}
        className="min-h-0 flex-1"
        labels={axis.labels(labelsFit(width))}
      >
        {today === undefined ? null : (
          <span
            title={`Today: ${shortDay(dayOf(today))}`}
            className="absolute inset-y-0 left-(--x) w-px bg-control-off"
            style={{ "--x": percent(axis.at(today)) }}
          >
            {/* Near the plot's right edge the word reads to the line's left, inside the plot. */}
            <span
              className={cn(
                "absolute top-0 text-xs leading-none text-muted-foreground",
                axis.at(today) > nearRightEdge ? "right-1" : "left-1",
              )}
            >
              Today
            </span>
          </span>
        )}
        <svg
          aria-hidden
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
        >
          {ideal === undefined ? null : (
            <path
              d={pathOf([ideal.from, ideal.to], axis, top)}
              className="fill-none stroke-muted-foreground"
              strokeWidth={1}
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {series.map((entry, index) => (
            <TonePath
              key={entry.key}
              path={pathOf(entry.points, axis, top)}
              tone={entry.tone ?? seriesTone(index)}
            />
          ))}
        </svg>
        {series.map((entry, index) => (
          <Points
            key={entry.key}
            series={entry}
            tone={entry.tone ?? seriesTone(index)}
            axis={axis}
            top={top}
            format={format}
            unit={unit}
            below={belowEnds(series, top).has(entry.key)}
            live={targetsFit(width, axis.span)}
          />
        ))}
      </Plot>
      {series.length > 1 || ideal !== undefined ? (
        <Legend
          shape="line"
          items={[
            ...series.map((entry, index) => ({
              key: entry.key,
              label: entry.label,
              tone: entry.tone ?? seriesTone(index),
            })),
            ...(ideal === undefined
              ? []
              : [{ key: "ideal", label: ideal.label, tone: "neutral" as const }]),
          ]}
        />
      ) : null}
    </div>
  );
}

export { LineChart };
export type { IdealLine, LinePoint, LineSeries } from "#components/viz/line-parts.ts";
