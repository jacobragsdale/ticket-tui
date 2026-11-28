/* A tone as paint: a box (Swatch) or an SVG path (TonePath) in one of the chart tones, so the classes each tone
 * becomes are written once, here, where the lint and Tailwind read them. */

import { cn } from "@basis/ui";
import type { CSSProperties, ReactElement } from "react";

import type { Tone } from "#components/viz/tones.ts";

/** Each tone as a background, for a mark drawn as a box. */
const backgrounds: Readonly<Record<Tone, string>> = {
  "chart-1": "bg-chart-1",
  "chart-2": "bg-chart-2",
  "chart-3": "bg-chart-3",
  "chart-4": "bg-chart-4",
  "chart-5": "bg-chart-5",
  "chart-6": "bg-chart-6",
  "chart-7": "bg-chart-7",
  "chart-8": "bg-chart-8",
  destructive: "bg-destructive",
  info: "bg-info",
  muted: "bg-muted",
  neutral: "bg-control-off",
  success: "bg-success",
  warning: "bg-warning",
};

/** Each tone as an SVG fill, for an area. */
const fills: Readonly<Record<Tone, string>> = {
  "chart-1": "fill-chart-1",
  "chart-2": "fill-chart-2",
  "chart-3": "fill-chart-3",
  "chart-4": "fill-chart-4",
  "chart-5": "fill-chart-5",
  "chart-6": "fill-chart-6",
  "chart-7": "fill-chart-7",
  "chart-8": "fill-chart-8",
  destructive: "fill-destructive",
  info: "fill-info",
  muted: "fill-muted",
  neutral: "fill-control-off",
  success: "fill-success",
  warning: "fill-warning",
};

/** Each tone as an SVG stroke, for a line. */
const strokes: Readonly<Record<Tone, string>> = {
  "chart-1": "stroke-chart-1",
  "chart-2": "stroke-chart-2",
  "chart-3": "stroke-chart-3",
  "chart-4": "stroke-chart-4",
  "chart-5": "stroke-chart-5",
  "chart-6": "stroke-chart-6",
  "chart-7": "stroke-chart-7",
  "chart-8": "stroke-chart-8",
  destructive: "stroke-destructive",
  info: "stroke-info",
  muted: "stroke-muted",
  neutral: "stroke-control-off",
  success: "stroke-success",
  warning: "stroke-warning",
};

/** A box painted in `tone`: a bar, a segment, a dot or a legend's square; `className` gives its shape and place. */
function Swatch({
  tone,
  className,
  style,
}: {
  readonly tone: Tone;
  readonly className?: string | undefined;
  readonly style?: CSSProperties | undefined;
}): ReactElement {
  return <span aria-hidden className={cn(className, backgrounds[tone])} style={style} />;
}

/** An SVG path in `tone`: a line stroked in it, or an area filled with it and edged in the card's colour. */
function TonePath({
  tone,
  path,
  area = false,
}: {
  readonly tone: Tone;
  /** The path's SVG data. */
  readonly path: string;
  readonly area?: boolean;
}): ReactElement {
  return area ? (
    <path
      d={path}
      className={cn("stroke-card", fills[tone])}
      strokeWidth={1}
      vectorEffect="non-scaling-stroke"
    />
  ) : (
    <path
      d={path}
      className={cn("fill-none", strokes[tone])}
      strokeWidth={2}
      strokeLinejoin="round"
      strokeLinecap="round"
      vectorEffect="non-scaling-stroke"
    />
  );
}

export { Swatch, TonePath };
