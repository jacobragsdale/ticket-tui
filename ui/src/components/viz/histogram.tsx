/* Counts by whole-number bucket, such as items by age in days: touching columns over a quiet grid, labelled vertical
 * marker lines such as P50, P70 and P85, and the last bucket open-ended, "30+", when it gathers everything past it.
 * Given `target`, every column opens the rows it counts; where the chart is too narrow for each bucket to be a 24px
 * target, neighbouring buckets gather into bins ("4–5"), each its own target, so every bar stays clickable at any
 * width. Size it with a height class, such as `h-40`. */

import { cn } from "@basis/ui";
import type { NumberFormat } from "@basis/ui";
import type { ReactElement } from "react";

import { Plot } from "#components/viz/axis.tsx";
import { binWidth, labelsFit, usePlotWidth } from "#components/viz/fit.ts";
import { Mark } from "#components/viz/mark.tsx";
import {
  bandCentre,
  binned,
  binPosition,
  fraction,
  labelShown,
  labelStep,
  niceMax,
  niceTicks,
  percent,
} from "#components/viz/scale.ts";
import type { Bin } from "#components/viz/scale.ts";
import { Swatch } from "#components/viz/swatch.tsx";
import { amount } from "#components/viz/text.ts";
import type { MarkTarget, Tone } from "#components/viz/tones.ts";

interface Bucket {
  /** The bucket's lower bound, such as 5 for items 5 days old. */
  readonly bucket: number;
  readonly count: number;
}

/** A labelled vertical line at a bucket, such as `{ value: 8, label: "P85" }`. */
interface HistogramMarker {
  readonly value: number;
  readonly label: string;
}

/** How a histogram words its bins. */
interface Words {
  readonly bucketUnit: string | undefined;
  readonly unit: string | undefined;
  readonly format: NumberFormat | undefined;
}

/** A bin's x label: `5`, `4–5` for a gathered bin, or `30+` for the open-ended last. */
function binText(bin: Bin): string {
  if (bin.open) {
    return `${String(bin.from)}+`;
  }
  return bin.from === bin.to ? String(bin.from) : `${String(bin.from)}–${String(bin.to)}`;
}

/** A bucket value with the buckets' unit: `8 d`. */
function withUnit(text: string, words: Words): string {
  return words.bucketUnit === undefined ? text : `${text} ${words.bucketUnit}`;
}

/** A bin's title: `4–5 d: 12 items`. */
function binTitle(bin: Bin, words: Words): string {
  return `${withUnit(binText(bin), words)}: ${amount(bin.count, words.format, words.unit)}`;
}

const noMarkers: readonly HistogramMarker[] = [];

/** Where each marker's label sits, in turn, so three close together (P50, P70, P85) do not print over each other. */
const markerRows = ["-top-2", "top-2", "top-6"] as const;

/** The room a bin's label takes, in pixels: two or three digits, or a range such as "10–11". */
const bucketRoom = 32;
const rangeRoom = 48;

function Histogram({
  buckets,
  label,
  markers = noMarkers,
  openEnded = true,
  target,
  bucketUnit,
  unit,
  tone = "chart-1",
  format,
  className,
}: {
  /** The buckets, in order, each one wide, with none missing. */
  readonly buckets: readonly Bucket[];
  /** What the chart shows, for the accessible name: "Open items by age in days". */
  readonly label: string;
  readonly markers?: readonly HistogramMarker[];
  /** Whether the last bucket gathers everything past it, labelled `30+`: yes unless set. */
  readonly openEnded?: boolean;
  /** What a bin opens: the rows from bucket `from` to `to`, both included, `to` undefined for the open-ended last. */
  readonly target?: ((from: number, to: number | undefined) => MarkTarget | undefined) | undefined;
  /** The buckets' unit, in titles: "d" makes "5 d: 12 items". */
  readonly bucketUnit?: string | undefined;
  /** What is counted, in titles: "items". */
  readonly unit?: string | undefined;
  readonly tone?: Tone;
  readonly format?: NumberFormat | undefined;
  /** Its height, such as `h-40`, and its placement. */
  readonly className?: string | undefined;
}): ReactElement {
  const [plotRef, width] = usePlotWidth<HTMLDivElement>();
  const size = target === undefined ? 1 : binWidth(width, buckets.length, openEnded);
  const bins = binned(buckets, size, openEnded);
  const top = niceMax(Math.max(0, ...bins.map((bin) => bin.count)));
  const words: Words = { bucketUnit, format, unit };
  const step = labelStep(bins.length, labelsFit(width, size > 1 ? rangeRoom : bucketRoom));
  const name = [
    label,
    binned(buckets, 1, openEnded)
      .map((bin) => binTitle(bin, words))
      .join(", "),
    ...markers.map((marker) => `${marker.label} at ${withUnit(String(marker.value), words)}`),
  ].join("; ");
  return (
    <div
      role={target === undefined ? "img" : "group"}
      aria-label={name}
      className={cn("flex min-h-32 w-full min-w-0 flex-col", className)}
    >
      <Plot
        ticks={niceTicks(top)}
        top={top}
        format={format}
        plotRef={plotRef}
        centred
        className="min-h-0 flex-1"
        labels={bins.flatMap((bin, index) =>
          labelShown(index, bins.length, step) || index === 0
            ? [{ at: bandCentre(index, bins.length), key: String(bin.from), text: binText(bin) }]
            : [],
        )}
      >
        <div className="absolute inset-0 flex items-end gap-0.5">
          {bins.map((bin) => (
            <Mark
              key={bin.from}
              target={target?.(bin.from, bin.open ? undefined : bin.to)}
              title={binTitle(bin, words)}
              className="flex h-full min-w-0 flex-1 items-end rounded-t-sm hover:bg-muted"
            >
              <Swatch
                tone={tone}
                className={
                  bin.count > 0 ? "h-(--h) min-h-0.5 w-full rounded-t-sm" : "h-(--h) w-full"
                }
                style={{ "--h": percent(fraction(bin.count, top)) }}
              />
            </Mark>
          ))}
        </div>
        {markers.map((marker, index) => (
          <span
            key={marker.label}
            title={`${marker.label}: ${withUnit(String(marker.value), words)}`}
            className="pointer-events-none absolute inset-y-0 left-(--x) border-l border-dashed border-foreground"
            style={{ "--x": percent(binPosition(marker.value, bins)) }}
          >
            <span
              className={cn(
                "absolute left-1 text-xs leading-none font-medium whitespace-nowrap",
                markerRows[index % markerRows.length],
              )}
            >
              {marker.label}
            </span>
          </span>
        ))}
      </Plot>
    </div>
  );
}

export { Histogram, type Bucket, type HistogramMarker };
