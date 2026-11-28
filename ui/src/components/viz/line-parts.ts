/* What a line chart computes before it draws: its types, the paths of its lines, the dates it spans, which end labels
 * go below their point, and its words for assistive technology. */

import type { NumberFormat } from "@basis/ui";

import type { DateAxis } from "#components/viz/dates.ts";
import { dayOf, fraction, shortDay } from "#components/viz/scale.ts";
import { amount } from "#components/viz/text.ts";
import type { MarkTarget, Tone } from "#components/viz/tones.ts";

interface LinePoint {
  /** The day, as an ISO date or date-time. */
  readonly date: string;
  readonly value: number;
  readonly target?: MarkTarget | undefined;
}

interface LineSeries {
  readonly key: string;
  readonly label: string;
  readonly tone?: Tone | undefined;
  readonly points: readonly LinePoint[];
}

/** A straight dashed line from one point to another, such as a sprint's ideal burn-up. */
interface IdealLine {
  readonly from: { readonly date: string; readonly value: number };
  readonly to: { readonly date: string; readonly value: number };
  readonly label: string;
}

/** How close two end labels may come, as a share of the plot's height, before the lower one goes below its point. */
const labelGap = 0.12;

/** The SVG path of points on a 100-by-100 box, y up. */
function pathOf(
  points: readonly { readonly date: string; readonly value: number }[],
  axis: DateAxis,
  top: number,
): string {
  return points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${String(axis.at(point.date) * 100)} ${String(100 - fraction(point.value, top) * 100)}`,
    )
    .join(" ");
}

/** A series' words: `Done from 0 on 23 Nov to 16 on 27 Nov`. */
function seriesText(
  series: LineSeries,
  format: NumberFormat | undefined,
  unit: string | undefined,
): string {
  const [first] = series.points;
  const last = series.points.at(-1);
  if (first === undefined || last === undefined) {
    return `${series.label}: none`;
  }
  return `${series.label} from ${amount(first.value, format, unit)} on ${shortDay(dayOf(first.date))} to ${amount(last.value, format, unit)} on ${shortDay(dayOf(last.date))}`;
}

/** Which series' end labels go below their point: the lower of any two that come within `labelGap`. */
function belowEnds(series: readonly LineSeries[], top: number): ReadonlySet<string> {
  const ends = series
    .flatMap((entry) => {
      const last = entry.points.at(-1);
      return last === undefined ? [] : [{ key: entry.key, y: fraction(last.value, top) }];
    })
    .toSorted((left, right) => right.y - left.y);
  return new Set(
    ends
      .filter((end, index) => index > 0 && (ends[index - 1]?.y ?? 1) - end.y < labelGap)
      .map((end) => end.key),
  );
}

/** The chart's words: its label, each series from first to last, the ideal line and today. */
function lineName(
  label: string,
  {
    series,
    ideal,
    today,
  }: { series: readonly LineSeries[]; ideal: IdealLine | undefined; today: string | undefined },
  format: NumberFormat | undefined,
  unit: string | undefined,
): string {
  return [
    label,
    ...series.map((entry) => seriesText(entry, format, unit)),
    ...(ideal === undefined
      ? []
      : [
          `${ideal.label} from ${amount(ideal.from.value, format, unit)} to ${amount(ideal.to.value, format, unit)}`,
        ]),
    ...(today === undefined ? [] : [`today is ${shortDay(dayOf(today))}`]),
  ].join("; ");
}

/** Every date the chart spans: its points', the ideal line's ends and today. */
function datesOf(
  series: readonly LineSeries[],
  ideal: IdealLine | undefined,
  today: string | undefined,
): readonly string[] {
  return [
    ...series.flatMap((entry) => entry.points.map((point) => point.date)),
    ...(ideal === undefined ? [] : [ideal.from.date, ideal.to.date]),
    ...(today === undefined ? [] : [today]),
  ];
}

export { belowEnds, datesOf, lineName, pathOf, type IdealLine, type LinePoint, type LineSeries };
