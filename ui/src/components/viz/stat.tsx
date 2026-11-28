/* A figure on a tile: its label, the value large, an optional line or small chart under it, and an optional tone that
 * says "look here". Given a target, the whole tile is one link or button that opens the rows it counts. The
 * framework's StatCard takes neither a link nor a tone and sets the value in tabular figures, which look loose at
 * this size, so the tile is built here from a Card. */

import { Card, CardContent, cn } from "@basis/ui";
import type { ReactElement, ReactNode } from "react";

import { Mark } from "#components/viz/mark.tsx";
import { chosen } from "#components/viz/tones.ts";
import type { MarkTarget } from "#components/viz/tones.ts";

type StatTone = "warning" | "destructive" | "success" | "info";

const valueTones: Readonly<Record<StatTone, string>> = {
  destructive: "text-destructive",
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
};

const dotTones: Readonly<Record<StatTone, string>> = {
  destructive: "bg-destructive",
  info: "bg-info",
  success: "bg-success",
  warning: "bg-warning",
};

function Stat({
  label,
  value,
  sub,
  tone,
  target,
  title,
  className,
}: {
  /** What the figure is, in sentence case: "In progress". */
  readonly label: string;
  /** The figure, through a number component, such as `<Num value={10} />`. */
  readonly value: ReactNode;
  /** A line under it: text, or a small chart such as a Sparkline or a SegmentBar. */
  readonly sub?: ReactNode;
  readonly tone?: StatTone | undefined;
  readonly target?: MarkTarget | undefined;
  /** The tile's title on hover, such as "Open the 10 items in progress"; its label unless set. */
  readonly title?: string | undefined;
  /** Its placement, such as a grid cell. */
  readonly className?: string | undefined;
}): ReactElement {
  const tile = (
    <Card size="sm" className="h-full w-full">
      <CardContent>
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground group-hover:text-foreground">
            {tone === undefined ? null : (
              <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dotTones[tone])} />
            )}
            {label}
          </span>
          <span
            className={cn(
              "text-2xl leading-tight font-semibold tracking-tight proportional-nums",
              tone === undefined ? null : valueTones[tone],
            )}
          >
            {value}
          </span>
          {sub === undefined ? null : (
            <span className="flex min-h-4 items-center text-xs text-muted-foreground">{sub}</span>
          )}
        </div>
      </CardContent>
    </Card>
  );
  if (!chosen(target)) {
    return <div className={cn("flex min-w-0", className)}>{tile}</div>;
  }
  return (
    <Mark
      target={target}
      title={title ?? label}
      named
      className={cn("group flex min-w-0 rounded-xl text-left", className)}
    >
      {tile}
    </Mark>
  );
}

export { Stat, type StatTone };
