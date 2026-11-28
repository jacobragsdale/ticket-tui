/* One whole split into its parts: a thin bar whose segments take widths proportional to their values, in their
 * tones, a 2px gap between them, with a legend of each part's name and amount beneath. A part at zero draws nothing.
 * `xs` is a 4px sliver for a table row or a group header, with no legend; `md` an 8px bar whose segments, given
 * targets, open what they count. */

import { cn } from "@basis/ui";
import type { NumberFormat } from "@basis/ui";
import type { ReactElement } from "react";

import { Legend } from "#components/viz/legend.tsx";
import { Mark } from "#components/viz/mark.tsx";
import { amount, labelled, listed } from "#components/viz/text.ts";
import { Swatch } from "#components/viz/swatch.tsx";
import { chosen } from "#components/viz/tones.ts";
import type { MarkTarget, Tone } from "#components/viz/tones.ts";

interface Segment {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly tone: Tone;
  readonly target?: MarkTarget | undefined;
}

/** The bar's row: a 4px sliver, an 8px bar, or, when its segments are targets, a 24px row to hit with the bar in it. */
const trackLooks = { md: "h-2", target: "h-8 items-center", xs: "h-1" } as const;

function trackOf(size: "xs" | "md", interactive: boolean): keyof typeof trackLooks {
  if (size === "xs") {
    return "xs";
  }
  return interactive ? "target" : "md";
}

function SegmentBar({
  segments,
  label,
  size = "md",
  legend,
  format,
  unit,
  className,
}: {
  readonly segments: readonly Segment[];
  /** What the whole is, for the accessible name: "Sprint 24 by state". */
  readonly label: string;
  readonly size?: "xs" | "md";
  /** Whether the legend shows under the bar: yes at `md` unless set, never at `xs`. */
  readonly legend?: boolean;
  readonly format?: NumberFormat | undefined;
  readonly unit?: string | undefined;
  readonly className?: string | undefined;
}): ReactElement {
  const shown = segments.filter((segment) => segment.value > 0);
  const total = shown.reduce((sum, segment) => sum + segment.value, 0);
  const interactive = segments.some((segment) => chosen(segment.target));
  const name = `${label}: ${total > 0 ? listed(shown, format, unit) : "none"}${
    shown.length > 1 ? `, ${amount(total, format, unit)} in all` : ""
  }`;
  return (
    <div
      role={interactive ? "group" : "img"}
      aria-label={name}
      className={cn("flex w-full min-w-0 flex-col gap-1", className)}
    >
      <div
        className={cn(
          "flex w-full gap-0.5",
          trackLooks[trackOf(size, interactive)],
          total === 0 ? "rounded-full bg-muted" : null,
        )}
      >
        {shown.map((segment) => (
          <span
            key={segment.key}
            className="flex h-full min-w-1 basis-0 grow-(--share)"
            style={{ "--share": segment.value }}
          >
            <Mark
              target={segment.target}
              title={labelled(segment.label, segment.value, format, unit)}
              className="flex h-full w-full items-center rounded-sm"
            >
              <Swatch
                tone={segment.tone}
                className={size === "xs" ? "h-1 w-full rounded-sm" : "h-2 w-full rounded-sm"}
              />
            </Mark>
          </span>
        ))}
      </div>
      {(legend ?? size === "md") && size === "md" ? (
        <Legend
          format={format}
          items={segments.map((segment) => ({
            key: segment.key,
            label: segment.label,
            target: segment.target,
            tone: segment.tone,
            value: segment.value,
          }))}
        />
      ) : null}
    </div>
  );
}

export { SegmentBar, type Segment };
