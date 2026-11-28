/* A chart's legend: one entry per series or part, its swatch in the mark's tone, its name in text colours (never the
 * series colour), and its amount when given. An entry with a target opens what it counts, as its mark does. */

import { cn } from "@basis/ui";
import type { NumberFormat } from "@basis/ui";
import type { ReactElement } from "react";

import { Amount } from "#components/viz/amount.tsx";
import { Mark } from "#components/viz/mark.tsx";
import { labelled } from "#components/viz/text.ts";
import { Swatch } from "#components/viz/swatch.tsx";
import type { MarkTarget, Tone } from "#components/viz/tones.ts";

interface LegendItem {
  readonly key: string;
  readonly label: string;
  readonly tone: Tone;
  /** Its amount, shown after the name. */
  readonly value?: number | undefined;
  readonly target?: MarkTarget | undefined;
}

/** A row of `label value` entries, each keyed by a swatch: a square for bars and areas, a short line for lines. */
function Legend({
  items,
  shape = "box",
  format,
  className,
}: {
  readonly items: readonly LegendItem[];
  readonly shape?: "box" | "line";
  readonly format?: NumberFormat | undefined;
  readonly className?: string | undefined;
}): ReactElement {
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs", className)}>
      {items.map((item) => (
        <li key={item.key} className="flex">
          <Mark
            named
            target={item.target}
            title={item.value === undefined ? item.label : labelled(item.label, item.value, format)}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-sm text-muted-foreground hover:text-foreground"
          >
            <Swatch
              tone={item.tone}
              className={
                shape === "box" ? "size-2 shrink-0 rounded-sm" : "h-0.5 w-3 shrink-0 rounded-full"
              }
            />
            <span>{item.label}</span>{" "}
            {item.value === undefined ? null : (
              <span className="text-foreground tabular-nums">
                <Amount value={item.value} format={format} />
              </span>
            )}
          </Mark>
        </li>
      ))}
    </ul>
  );
}

export { Legend, type LegendItem };
