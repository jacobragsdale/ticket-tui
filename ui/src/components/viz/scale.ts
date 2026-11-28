/* The arithmetic every chart shares, kept pure so it is tested without a page: clean axis ticks, where a band's centre
 * falls, which x labels fit, the days of a range, and how a share becomes a CSS length. Positions are fractions of
 * the plot, 0 to 1, which a component turns into a percentage for a class such as `left-(--x)` to read. */

/** The steps a tick may take within a power of ten, smallest first. */
const ten = 10;
const niceSteps: readonly number[] = Object.values({ one: 1, two: 2, five: 5, ten });
/** How many steps an axis takes unless told: three, so it carries two or three labelled lines. */
const defaultSteps = 3;

/** The smallest clean step (1, 2 or 5 times a power of ten) that covers `span` in `count` steps. */
function niceStep(span: number, count: number): number {
  if (!(span > 0) || count < 1) {
    return 1;
  }
  const raw = span / count;
  const power = ten ** Math.floor(Math.log10(raw));
  const step = niceSteps.find((candidate) => candidate * power >= raw) ?? ten;
  return step * power;
}

/** The ticks of an axis from 0 that reaches `max` in at most `count` clean steps: `niceTicks(43, 3)` is
 * `[0, 20, 40, 60]`. An empty or negative domain gives `[0, 1]`, so a chart of zeroes still has an axis. Whole numbers
 * only when `whole` is set, as for counts. */
function niceTicks(max: number, count = defaultSteps, whole = true): readonly number[] {
  if (!(max > 0)) {
    return [0, 1];
  }
  const step = whole ? Math.max(1, niceStep(max, count)) : niceStep(max, count);
  const steps = Math.ceil(max / step);
  return Array.from({ length: steps + 1 }, (_, index) => index * step);
}

/** The top of the axis `niceTicks` draws: the last tick. */
function niceMax(max: number, count = defaultSteps, whole = true): number {
  return niceTicks(max, count, whole).at(-1) ?? 1;
}

/** Where band `index` of `count` has its centre, as a fraction of the width. */
function bandCentre(index: number, count: number): number {
  return count <= 0 ? 0 : (index + 1 / 2) / count;
}

/** Every how many categories an x label is shown so that at most `fit` show: 1 shows them all. */
function labelStep(count: number, fit: number): number {
  return count <= fit || fit < 1 ? 1 : Math.ceil(count / fit);
}

/** Whether the label of category `index` of `count` shows, every `step`, counted back from the last so the newest is
 * always labelled. */
function labelShown(index: number, count: number, step: number): boolean {
  return (count - 1 - index) % step === 0;
}

/** `value` as a fraction of `max`, clamped to 0 to 1; 0 when `max` is not above 0. */
function fraction(value: number, max: number): number {
  if (!(max > 0) || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value / max));
}

/** A fraction as the percentage a CSS variable holds, such as `"37.5%"`. */
function percent(share: number): string {
  return `${String(share * 100)}%`;
}

/** Stacked series: for each series and position, the base it sits on and its top, the first series at the bottom.
 * `stacked([[1, 2], [3, 4]])` is `[[{base 0, top 1}, {base 0, top 2}], [{base 1, top 4}, {base 2, top 6}]]`. */
function stacked(
  series: readonly (readonly number[])[],
): readonly (readonly { readonly base: number; readonly top: number }[])[] {
  const length = Math.max(0, ...series.map((values) => values.length));
  const running = Array.from({ length }, () => 0);
  return series.map((values) =>
    running.map((base, index) => {
      const top = base + Math.max(0, values[index] ?? 0);
      running[index] = top;
      return { base, top };
    }),
  );
}

/** The largest total of stacked series at any position. */
function stackedMax(series: readonly (readonly number[])[]): number {
  return Math.max(0, ...(stacked(series).at(-1) ?? []).map((point) => point.top));
}

/** A day as an ISO date, from an ISO date or date-time: `"2026-11-24T00:00:00Z"` is `2026-11-24`. */
function dayOf(value: string | Temporal.PlainDate): Temporal.PlainDate {
  if (typeof value !== "string") {
    return value;
  }
  return Temporal.PlainDate.from(value.slice(0, "YYYY-MM-DD".length));
}

/** Every day from `from` to `to`, both included; none when `to` is before `from`. */
function daysBetween(
  from: string | Temporal.PlainDate,
  to: string | Temporal.PlainDate,
): readonly Temporal.PlainDate[] {
  const first = dayOf(from);
  const last = dayOf(to);
  const count = first.until(last, { largestUnit: "days" }).days;
  return Array.from({ length: Math.max(0, count + 1) }, (_, index) => first.add({ days: index }));
}

/** How many days `day` is after `origin`. */
function dayIndex(origin: Temporal.PlainDate, day: Temporal.PlainDate): number {
  return origin.until(day, { largestUnit: "days" }).days;
}

const saturday = 6;

/** Whether a day falls on a Saturday or a Sunday. */
function isWeekend(day: Temporal.PlainDate): boolean {
  return day.dayOfWeek >= saturday;
}

const monthNames = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const weekdayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** A day as an axis names it: `24 Nov`. */
function shortDay(day: Temporal.PlainDate): string {
  return `${String(day.day)} ${monthNames[day.month - 1] ?? ""}`;
}

/** A day's weekday, short: `Tue`. */
function weekdayOf(day: Temporal.PlainDate): string {
  return weekdayNames[day.dayOfWeek - 1] ?? "";
}

/** A day with its weekday, as a title names it: `Tue 24 Nov`. */
function longDay(day: Temporal.PlainDate): string {
  return `${weekdayOf(day)} ${shortDay(day)}`;
}

/** Neighbouring buckets gathered into one bin: its first and last bucket, whether it is the open-ended last, and its
 * count. */
interface Bin {
  readonly from: number;
  readonly to: number;
  readonly open: boolean;
  readonly count: number;
}

/** Whole-number buckets, in order, gathered `size` at a time into bins; an open-ended last bucket stays a bin of its
 * own, so "30+" is never merged into a range. `binned([{bucket: 0, count: 2}, {bucket: 1, count: 3}], 2, false)` is
 * one bin from 0 to 1 counting 5. */
function binned(
  buckets: readonly { readonly bucket: number; readonly count: number }[],
  size: number,
  openEnded: boolean,
): readonly Bin[] {
  const last = openEnded ? buckets.at(-1) : undefined;
  const closed = last === undefined ? buckets : buckets.slice(0, -1);
  const step = Math.max(1, Math.floor(size));
  const bins = Array.from({ length: Math.ceil(closed.length / step) }, (_, index) => {
    const members = closed.slice(index * step, (index + 1) * step);
    return {
      count: members.reduce((sum, member) => sum + member.count, 0),
      from: members[0]?.bucket ?? 0,
      open: false,
      to: members.at(-1)?.bucket ?? 0,
    };
  });
  return last === undefined
    ? bins
    : [...bins, { count: last.count, from: last.bucket, open: true, to: last.bucket }];
}

/** Where `value` falls across bins, as a fraction of the width: the middle of its bucket within its bin. */
function binPosition(value: number, bins: readonly Bin[]): number {
  const index = bins.findIndex((bin) => value <= bin.to || bin.open);
  const at = index === -1 ? bins.length - 1 : index;
  const bin = bins[at];
  if (bin === undefined) {
    return 0;
  }
  const within =
    (Math.min(Math.max(value, bin.from), bin.to) - bin.from + 1 / 2) / (bin.to - bin.from + 1);
  return (at + within) / bins.length;
}

export {
  bandCentre,
  binPosition,
  binned,
  dayIndex,
  dayOf,
  daysBetween,
  fraction,
  isWeekend,
  labelShown,
  labelStep,
  longDay,
  niceMax,
  niceTicks,
  percent,
  shortDay,
  stacked,
  stackedMax,
  weekdayOf,
  type Bin,
};
