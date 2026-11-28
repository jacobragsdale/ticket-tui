/* A value against a limit: the faint track is the limit, the fill the value, and what passes the limit carries on
 * past it in the warning or destructive tone, so being over reads at a glance. An optional tick marks a point on the
 * same scale, such as today in a sprint or the 85th percentile of age; `value / limit unit` sits beside it. */

import { cn } from "@basis/ui";
import type { NumberFormat } from "@basis/ui";
import type { ReactElement } from "react";

import { Amount } from "#components/viz/amount.tsx";
import { Mark } from "#components/viz/mark.tsx";
import { fraction, percent } from "#components/viz/scale.ts";
import { amount } from "#components/viz/text.ts";
import { Swatch } from "#components/viz/swatch.tsx";
import { chosen } from "#components/viz/tones.ts";
import type { MarkTarget, Tone } from "#components/viz/tones.ts";

interface MeterMark {
  readonly value: number;
  /** What the tick is, such as "Today" or "85th percentile". */
  readonly label: string;
}

/** The meter's words, holding the text it shows: `Avery Chen, remaining against capacity: 43 / 36 h, 7 h over`. */
function meterName(
  label: string,
  { value, limit, mark }: { value: number; limit: number; mark: MeterMark | undefined },
  format: NumberFormat | undefined,
  unit: string | undefined,
): string {
  const over = value > limit ? `, ${amount(value - limit, format, unit)} over` : "";
  const tick = mark === undefined ? "" : `; ${mark.label} at ${amount(mark.value, format, unit)}`;
  return `${label}: ${amount(value, format)} / ${amount(limit, format, unit)}${over}${tick}`;
}

/** The bar's height by size. */
const heights = { md: "h-2", sm: "h-1.5", xs: "h-1" } as const;

/** The words' colour: quiet, or the over tone's text colour when over. */
const wordLooks = {
  destructive: "text-destructive",
  quiet: "text-muted-foreground",
  warning: "text-warning",
} as const;

function Meter({
  value,
  limit,
  label,
  unit,
  format,
  mark,
  tone = "info",
  over = "warning",
  size = "sm",
  text = true,
  target,
  className,
}: {
  readonly value: number;
  readonly limit: number;
  /** What is measured, for the accessible name: "Avery Chen, remaining against capacity". */
  readonly label: string;
  /** The unit after the limit, such as "h"; none unless set. */
  readonly unit?: string | undefined;
  readonly format?: NumberFormat | undefined;
  readonly mark?: MeterMark | undefined;
  /** The fill's tone up to the limit: info unless set. */
  readonly tone?: Tone;
  /** The tone of what passes the limit: warning unless set. */
  readonly over?: "warning" | "destructive";
  /** `xs` a 4px bar, `sm` 6px, `md` 8px. */
  readonly size?: "xs" | "sm" | "md";
  /** Whether `value / limit unit` shows beside the bar. */
  readonly text?: boolean;
  readonly target?: MarkTarget | undefined;
  readonly className?: string | undefined;
}): ReactElement {
  const scale = Math.max(value, limit, mark?.value ?? 0);
  const name = meterName(label, { limit, mark, value }, format, unit);
  const isOver = value > limit;
  const interactive = chosen(target);
  const bar = (
    <span
      className={cn("relative block min-w-6 flex-1", heights[size])}
      style={{
        "--at": percent(fraction(mark?.value ?? 0, scale)),
        "--fill": percent(fraction(Math.min(value, limit), scale)),
        "--over": percent(fraction(value - limit, scale)),
        "--track": percent(fraction(limit, scale)),
      }}
    >
      <span className="absolute inset-y-0 left-0 w-(--track) rounded-full bg-muted" />
      <Swatch tone={tone} className="absolute inset-y-0 left-0 w-(--fill) rounded-full" />
      {isOver ? (
        <Swatch
          tone={over}
          className="absolute inset-y-0 left-(--track) ml-0.5 w-(--over) rounded-full"
        />
      ) : null}
      {mark === undefined ? null : (
        <span
          title={`${mark.label}: ${amount(mark.value, format, unit)}`}
          className="absolute -inset-y-1 left-(--at) w-0.5 -translate-x-1/2 rounded-full bg-foreground"
        />
      )}
    </span>
  );
  const words = text ? (
    <span
      className={cn(
        "shrink-0 text-xs whitespace-nowrap tabular-nums",
        wordLooks[isOver ? over : "quiet"],
      )}
    >
      <Amount value={value} format={format} /> / <Amount value={limit} format={format} />
      {unit === undefined ? null : ` ${unit}`}
    </span>
  ) : null;
  const look = cn("flex w-full min-w-0 items-center gap-2", className);
  if (interactive) {
    return (
      <Mark target={target} title={name} className={cn(look, "min-h-8 rounded-sm")}>
        {bar}
        {words}
      </Mark>
    );
  }
  return (
    <span title={name} className={look}>
      <meter className="sr-only" aria-label={name} min={0} max={scale} value={value} />
      <span aria-hidden className="contents">
        {bar}
        {words}
      </span>
    </span>
  );
}

export { Meter, type MeterMark };
