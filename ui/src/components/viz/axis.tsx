/* The frame a chart with axes draws its marks in: a quiet y grid of two or three labelled ticks from zero, x labels
 * under the plot, and an optional dashed reference line with its name, such as the 8-hour day or the average. Every
 * label is HTML at its own size, so nothing stretches with the chart; the marks go in the plot, whose positions are
 * fractions of its width and height. */

import { cn } from "@basis/ui";
import type { NumberFormat } from "@basis/ui";
import type { ReactElement, ReactNode, Ref } from "react";

import { Amount } from "#components/viz/amount.tsx";
import { fraction, percent } from "#components/viz/scale.ts";
import { amount } from "#components/viz/text.ts";

/** A label under the plot, at `at`, a fraction of its width. */
interface XLabel {
  readonly key: string;
  readonly at: number;
  readonly text: string;
}

/** A horizontal line across the plot at `value`, named by `label`. */
interface Reference {
  readonly value: number;
  readonly label: string;
}

/** How near either end of the plot an x label is held inside it rather than centred on its point. */
const endShare = 0.08;

/** Where an x label sits on its point: centred, but held inside the plot at either end. */
function xLook(at: number, centred: boolean): string {
  if (centred) {
    return "-translate-x-1/2";
  }
  if (at < endShare) {
    return "translate-x-0";
  }
  return at > 1 - endShare ? "-translate-x-full" : "-translate-x-1/2";
}

function Plot({
  ticks,
  top,
  labels,
  reference,
  format,
  unit,
  plotRef,
  centred = false,
  className,
  children,
}: {
  /** The y ticks, from zero, as niceTicks gives them. */
  readonly ticks: readonly number[];
  /** The value at the top of the plot: the last tick. */
  readonly top: number;
  readonly labels: readonly XLabel[];
  readonly reference?: Reference | undefined;
  readonly format?: NumberFormat | undefined;
  readonly unit?: string | undefined;
  /** The plot's element, which a chart measures to fit its x labels. */
  readonly plotRef?: Ref<HTMLDivElement> | undefined;
  /** Whether x labels centre on their points even at the ends, as under columns, whose bands leave room. */
  readonly centred?: boolean;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}): ReactElement {
  // The widest tick label, drawn unseen in the gutter and under it, so the gutter fits its labels and the x labels
  // line up with the plot.
  const [widest = ""] = ticks
    .map((tick) => amount(tick, format))
    .toSorted((left, right) => right.length - left.length);
  const gutter = (
    <span
      aria-hidden
      className="invisible block h-0 overflow-hidden pr-2 text-xs whitespace-nowrap tabular-nums"
    >
      {widest}
    </span>
  );
  return (
    <div className={cn("flex w-full min-w-0 flex-col pt-2", className)}>
      <div className="flex min-h-0 flex-1">
        <div aria-hidden className="relative shrink-0">
          {gutter}
          {ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-2 bottom-(--at) translate-y-1/2 text-xs leading-none text-muted-foreground tabular-nums"
              style={{ "--at": percent(fraction(tick, top)) }}
            >
              <Amount value={tick} format={format} />
            </span>
          ))}
        </div>
        <div ref={plotRef} className="relative min-w-0 flex-1">
          {ticks.map((tick) => (
            <span
              key={tick}
              aria-hidden
              className={cn(
                "absolute inset-x-0 bottom-(--at) h-px",
                tick === 0 ? "bg-border" : "bg-edge",
              )}
              style={{ "--at": percent(fraction(tick, top)) }}
            />
          ))}
          {children}
          {reference === undefined ? null : (
            <span
              title={`${reference.label}: ${amount(reference.value, format, unit)}`}
              className="pointer-events-none absolute inset-x-0 bottom-(--at) border-t border-dashed border-muted-foreground"
              style={{ "--at": percent(fraction(reference.value, top)) }}
            >
              <span className="absolute right-0 bottom-0.5 bg-card px-1 text-xs leading-none text-muted-foreground">
                {reference.label}
              </span>
            </span>
          )}
        </div>
      </div>
      <div aria-hidden className="flex h-5 shrink-0">
        <span className="shrink-0">{gutter}</span>
        <span className="relative min-w-0 flex-1">
          {labels.map((label) => (
            <span
              key={label.key}
              className={cn(
                "absolute top-1.5 left-(--at) text-xs leading-none whitespace-nowrap text-muted-foreground",
                xLook(label.at, centred),
              )}
              style={{ "--at": percent(label.at) }}
            >
              {label.text}
            </span>
          ))}
        </span>
      </div>
    </div>
  );
}

export { Plot, type Reference, type XLabel };
