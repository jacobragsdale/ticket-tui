/* Labelled horizontal bars, one row each, in the order given: the label (any node, so a person's link fits), the bar
 * scaled to the largest value, and the value. A row with a target opens what it counts from its bar and value; the
 * label stays its own node, so a link in it is never nested in another. */

import { cn } from "@basis/ui";
import type { NumberFormat } from "@basis/ui";
import type { ReactElement, ReactNode } from "react";

import { Amount } from "#components/viz/amount.tsx";
import { Mark } from "#components/viz/mark.tsx";
import { fraction, percent } from "#components/viz/scale.ts";
import { labelled, listed } from "#components/viz/text.ts";
import { Swatch } from "#components/viz/swatch.tsx";
import { chosen } from "#components/viz/tones.ts";
import type { MarkTarget, Tone } from "#components/viz/tones.ts";

interface BarRow {
  readonly key: string;
  /** What the row shows on its left: text, or a node such as a person's link. */
  readonly label: ReactNode;
  /** The label as words, for titles and the accessible name; `label` when that is a string. */
  readonly name?: string | undefined;
  readonly value: number;
  readonly tone?: Tone | undefined;
  readonly target?: MarkTarget | undefined;
}

function nameOf(row: BarRow): string {
  return row.name ?? (typeof row.label === "string" ? row.label : row.key);
}

function BarList({
  rows,
  label,
  max,
  unit,
  format,
  tone = "chart-1",
  className,
}: {
  readonly rows: readonly BarRow[];
  /** What the list shows, for the accessible name: "Open items by area". */
  readonly label: string;
  /** The value a full bar stands for; the largest row's unless set. */
  readonly max?: number | undefined;
  readonly unit?: string | undefined;
  readonly format?: NumberFormat | undefined;
  /** The bars' tone unless a row sets its own: the first chart colour. */
  readonly tone?: Tone;
  readonly className?: string | undefined;
}): ReactElement {
  const top = max ?? Math.max(0, ...rows.map((row) => row.value));
  const name = `${label}: ${
    rows.length === 0
      ? "none"
      : listed(
          rows.map((row) => ({ label: nameOf(row), value: row.value })),
          format,
          unit,
        )
  }`;
  return (
    <ul aria-label={name} className={cn("flex w-full min-w-0 flex-col", className)}>
      {rows.map((row) => (
        <li key={row.key} className="flex min-h-7 min-w-0 items-center gap-3 text-sm">
          <span className="w-2/5 max-w-48 min-w-0 shrink-0 truncate">{row.label}</span>
          <Mark
            target={row.target}
            title={labelled(nameOf(row), row.value, format, unit)}
            className={cn(
              "flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-sm",
              chosen(row.target) ? "group" : null,
            )}
          >
            <span
              className="relative h-2 min-w-0 flex-1"
              style={{ "--fill": percent(fraction(row.value, top)) }}
            >
              <Swatch
                tone={row.tone ?? tone}
                className={
                  row.value > 0
                    ? "absolute inset-y-0 left-0 w-(--fill) min-w-0.5 rounded-r-sm group-hover:opacity-80"
                    : "absolute inset-y-0 left-0 w-(--fill) rounded-r-sm"
                }
              />
            </span>
            <span className="w-10 shrink-0 text-right text-xs text-muted-foreground tabular-nums group-hover:text-foreground">
              <Amount value={row.value} format={format} />
            </span>
          </Mark>
        </li>
      ))}
    </ul>
  );
}

export { BarList, type BarRow };
