/* Vertical bars over ordered categories, such as weeks or days: one or two series, side by side or stacked, over a
 * quiet y grid with two or three labelled ticks, x labels thinned to what fits, and an optional dashed reference line,
 * such as the 8-hour day or the average. A category with a target is one link or button the height of the plot, so
 * the whole column is the hit target. Size it with a height class, such as `h-48`. */

import { cn } from "@basis/ui";
import type { NumberFormat } from "@basis/ui";
import type { ReactElement } from "react";

import { Plot } from "#components/viz/axis.tsx";
import type { Reference } from "#components/viz/axis.tsx";
import { labelsFit, targetsFit, usePlotWidth } from "#components/viz/fit.ts";
import { Legend } from "#components/viz/legend.tsx";
import { Mark } from "#components/viz/mark.tsx";
import {
  bandCentre,
  fraction,
  labelShown,
  labelStep,
  niceMax,
  niceTicks,
  percent,
} from "#components/viz/scale.ts";
import { amount, listed } from "#components/viz/text.ts";
import { Swatch } from "#components/viz/swatch.tsx";
import { chosen, seriesTone } from "#components/viz/tones.ts";
import type { MarkTarget, Tone } from "#components/viz/tones.ts";

interface ColumnSeries {
  readonly key: string;
  readonly label: string;
  readonly tone?: Tone | undefined;
}

interface Column {
  readonly key: string;
  /** The category's name under the axis, such as "24 Nov" or "W47". */
  readonly label: string;
  /** One value per series, in the series' order. */
  readonly values: readonly number[];
  readonly target?: MarkTarget | undefined;
}

/** A column's words, for its title: `24 Nov: Done 4, Added 2`, or `24 Nov: 4 h` for one series. */
function columnText(
  column: Column,
  series: readonly ColumnSeries[],
  format: NumberFormat | undefined,
  unit: string | undefined,
): string {
  if (series.length === 1) {
    return `${column.label}: ${amount(column.values[0] ?? 0, format, unit)}`;
  }
  const entries = series.map((entry, index) => ({
    label: entry.label,
    value: column.values[index] ?? 0,
  }));
  return `${column.label}: ${listed(entries, format, unit)}`;
}

function Bars({
  column,
  series,
  top,
  stacked,
}: {
  readonly column: Column;
  readonly series: readonly ColumnSeries[];
  readonly top: number;
  readonly stacked: boolean;
}): ReactElement {
  if (stacked) {
    const total = column.values.reduce((sum, value) => sum + Math.max(0, value), 0);
    return (
      <span
        className="flex h-(--h) w-full max-w-6 flex-col-reverse gap-0.5"
        style={{ "--h": percent(fraction(total, top)) }}
      >
        {series.map((entry, index) => {
          const value = column.values[index] ?? 0;
          return value > 0 ? (
            <Swatch
              key={entry.key}
              tone={entry.tone ?? seriesTone(index)}
              className="min-h-0.5 basis-0 grow-(--share) last:rounded-t-sm"
              style={{ "--share": value }}
            />
          ) : null;
        })}
      </span>
    );
  }
  return (
    <span className="flex h-full w-full max-w-10 items-end justify-center gap-0.5">
      {series.map((entry, index) => {
        const value = column.values[index] ?? 0;
        return (
          <Swatch
            key={entry.key}
            tone={entry.tone ?? seriesTone(index)}
            className={
              value > 0 ? "h-(--h) min-h-0.5 w-full max-w-6 rounded-t-sm" : "h-(--h) w-full max-w-6"
            }
            style={{ "--h": percent(fraction(value, top)) }}
          />
        );
      })}
    </span>
  );
}

function ColumnChart({
  columns,
  series,
  label,
  stacked = false,
  reference,
  unit,
  format,
  className,
}: {
  readonly columns: readonly Column[];
  /** The series each column's values are of: one or two, in order. */
  readonly series: readonly ColumnSeries[];
  /** What the chart shows, for the accessible name: "Hours logged per day". */
  readonly label: string;
  /** Whether two series stack in one column rather than stand side by side. */
  readonly stacked?: boolean;
  readonly reference?: Reference | undefined;
  readonly unit?: string | undefined;
  readonly format?: NumberFormat | undefined;
  /** Its height, such as `h-48`, and its placement. */
  readonly className?: string | undefined;
}): ReactElement {
  const [plotRef, width] = usePlotWidth<HTMLDivElement>();
  const largest = Math.max(
    reference?.value ?? 0,
    ...columns.map((column) =>
      stacked
        ? column.values.reduce((sum, value) => sum + Math.max(0, value), 0)
        : Math.max(0, ...column.values),
    ),
  );
  const whole = format?.decimals === undefined || format.decimals === 0;
  const ticks = niceTicks(largest, undefined, whole);
  const top = niceMax(largest, undefined, whole);
  const step = labelStep(columns.length, labelsFit(width));
  const interactive = columns.some((column) => chosen(column.target));
  const name = `${label}: ${columns.map((column) => columnText(column, series, format, unit)).join("; ")}${
    reference === undefined ? "" : `; ${reference.label} ${amount(reference.value, format, unit)}`
  }`;
  return (
    <div
      role={interactive ? "group" : "img"}
      aria-label={name}
      className={cn("flex min-h-32 w-full min-w-0 flex-col gap-2", className)}
    >
      <Plot
        ticks={ticks}
        top={top}
        format={format}
        unit={unit}
        reference={reference}
        plotRef={plotRef}
        centred
        className="min-h-0 flex-1"
        labels={columns.flatMap((column, index) =>
          labelShown(index, columns.length, step)
            ? [{ at: bandCentre(index, columns.length), key: column.key, text: column.label }]
            : [],
        )}
      >
        <div className="absolute inset-0 flex items-end">
          {columns.map((column) => (
            <Mark
              key={column.key}
              target={targetsFit(width, columns.length) ? column.target : undefined}
              title={columnText(column, series, format, unit)}
              className="flex h-full min-w-0 flex-1 items-end justify-center rounded-sm px-0.5 hover:bg-muted"
            >
              <Bars column={column} series={series} top={top} stacked={stacked} />
            </Mark>
          ))}
        </div>
      </Plot>
      {series.length > 1 ? (
        <Legend
          format={format}
          items={series.map((entry, index) => ({
            key: entry.key,
            label: entry.label,
            tone: entry.tone ?? seriesTone(index),
          }))}
        />
      ) : null}
    </div>
  );
}

export { ColumnChart, type Column, type ColumnSeries };
