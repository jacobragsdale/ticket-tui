/* The charts' arithmetic: clean ticks, band centres, label thinning, stacking, bins and days. */

import { describe, expect, it } from "vite-plus/test";

import { binWidth, labelsFit, targetsFit } from "#components/viz/fit.ts";
import {
  bandCentre,
  binPosition,
  binned,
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
} from "#components/viz/scale.ts";

describe("niceTicks", () => {
  it("reaches past the largest value in clean steps from zero", () => {
    expect(niceTicks(43)).toStrictEqual([0, 20, 40, 60]);
    expect(niceTicks(9)).toStrictEqual([0, 5, 10]);
    expect(niceTicks(8, 2)).toStrictEqual([0, 5, 10]);
    expect(niceTicks(1200)).toStrictEqual([0, 500, 1000, 1500]);
    expect(niceMax(69)).toBe(100);
  });

  it("keeps an axis for nothing, and whole steps for small counts", () => {
    expect(niceTicks(0)).toStrictEqual([0, 1]);
    expect(niceTicks(Number.NaN)).toStrictEqual([0, 1]);
    expect(niceTicks(2)).toStrictEqual([0, 1, 2]);
    expect(niceTicks(0.6, 3, false)).toStrictEqual([0, 0.2, 0.4, 0.6000000000000001]);
  });
});

describe("bands and labels", () => {
  it("puts a band's centre in the middle of its share", () => {
    expect(bandCentre(0, 4)).toBe(0.125);
    expect(bandCentre(3, 4)).toBe(0.875);
    expect(bandCentre(0, 0)).toBe(0);
  });

  it("thins labels to what fits, always keeping the last", () => {
    expect(labelStep(5, 8)).toBe(1);
    expect(labelStep(12, 5)).toBe(3);
    const shown = Array.from({ length: 12 }, (_, index) => index).filter((index) =>
      labelShown(index, 12, 3),
    );
    expect(shown).toStrictEqual([2, 5, 8, 11]);
  });

  it("measures fit by width", () => {
    expect(labelsFit(560)).toBe(10);
    expect(labelsFit(10)).toBe(2);
    expect(targetsFit(300, 10)).toBe(true);
    expect(targetsFit(300, 31)).toBe(false);
    expect(binWidth(300, 31)).toBe(3);
    expect(binWidth(800, 31)).toBe(1);
    // The open-ended last bucket is a bin of its own: 30 gathered by 3 and one more is 11 bins, too many for 250.
    expect(binWidth(250, 31, true)).toBe(4);
    expect(binWidth(300, 31, true)).toBe(3);
    expect(binWidth(10, 1, true)).toBe(1);
  });
});

describe("fraction and percent", () => {
  it("clamps a share to the plot", () => {
    expect(fraction(5, 10)).toBe(0.5);
    expect(fraction(15, 10)).toBe(1);
    expect(fraction(-1, 10)).toBe(0);
    expect(fraction(3, 0)).toBe(0);
    expect(percent(0.375)).toBe("37.5%");
  });
});

describe("stacked", () => {
  it("sits each series on the ones before it", () => {
    expect(
      stacked([
        [1, 2],
        [3, 4],
      ]),
    ).toStrictEqual([
      [
        { base: 0, top: 1 },
        { base: 0, top: 2 },
      ],
      [
        { base: 1, top: 4 },
        { base: 2, top: 6 },
      ],
    ]);
    expect(
      stackedMax([
        [1, 2],
        [3, 4],
      ]),
    ).toBe(6);
  });
});

describe("binned", () => {
  const buckets = Array.from({ length: 6 }, (_, bucket) => ({ bucket, count: bucket + 1 }));

  it("gathers buckets and keeps the open-ended last apart", () => {
    expect(binned(buckets, 2, true)).toStrictEqual([
      { count: 3, from: 0, open: false, to: 1 },
      { count: 7, from: 2, open: false, to: 3 },
      { count: 5, from: 4, open: false, to: 4 },
      { count: 6, from: 5, open: true, to: 5 },
    ]);
    expect(binned(buckets, 1, false)).toHaveLength(6);
  });

  it("places a value in the middle of its bucket within its bin", () => {
    const bins = binned(buckets, 2, false);
    expect(binPosition(0, bins)).toBe(0.25 / 3);
    expect(binPosition(5, bins)).toBe((2 + 0.75) / 3);
  });
});

describe("days", () => {
  it("lists a range and names its days", () => {
    const days = daysBetween("2026-11-27", "2026-11-30T00:00:00Z");
    expect(days.map((day) => day.toString())).toStrictEqual([
      "2026-11-27",
      "2026-11-28",
      "2026-11-29",
      "2026-11-30",
    ]);
    expect(days.map((day) => isWeekend(day))).toStrictEqual([false, true, true, false]);
    expect(shortDay(Temporal.PlainDate.from("2026-11-24"))).toBe("24 Nov");
    expect(longDay(Temporal.PlainDate.from("2026-11-24"))).toBe("Tue 24 Nov");
    expect(daysBetween("2026-11-30", "2026-11-27")).toHaveLength(0);
  });
});
