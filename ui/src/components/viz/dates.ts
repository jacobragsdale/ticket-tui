/* The x axis of a chart over dates: the days it spans, where a day falls across it, and which days are labelled, so a
 * line chart and a stacked area place their marks and labels alike. */

import { defaultZone } from "@basis/ui";
import { dayIndex, dayOf, labelShown, labelStep, shortDay } from "#components/viz/scale.ts";
import type { XLabel } from "#components/viz/axis.tsx";

interface DateAxis {
  readonly first: Temporal.PlainDate;
  readonly span: number;
  /** Where a day falls, as a fraction of the plot's width. */
  readonly at: (day: string | Temporal.PlainDate) => number;
  /** The labelled days, thinned to `fit` and counted back from the last. */
  readonly labels: (fit: number) => readonly XLabel[];
}

function dateAxis(dates: readonly (string | Temporal.PlainDate)[]): DateAxis {
  const days = dates
    .map((date) => dayOf(date))
    .toSorted((left, right) => Temporal.PlainDate.compare(left, right));
  const first = days[0] ?? Temporal.Now.plainDateISO(defaultZone);
  const last = days.at(-1) ?? first;
  const span = Math.max(1, dayIndex(first, last));
  const at = (day: string | Temporal.PlainDate): number => dayIndex(first, dayOf(day)) / span;
  return {
    at,
    first,
    labels: (fit) => {
      // The days there are: one for a single date, whose span is kept at 1 only to divide by.
      const count = dayIndex(first, last) + 1;
      const step = labelStep(count, fit);
      return Array.from({ length: count }, (_, index) => first.add({ days: index })).flatMap(
        (day, index) =>
          labelShown(index, count, step)
            ? [{ at: at(day), key: day.toString(), text: shortDay(day) }]
            : [],
      );
    },
    span,
  };
}

export { dateAxis, type DateAxis };
