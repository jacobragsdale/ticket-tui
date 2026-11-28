/* The vocabulary every chart shares: where a mark goes when it is chosen, and the tones a mark is painted in, which
 * swatch.tsx turns into classes. */

import type { LinkProps } from "@tanstack/react-router";

/** Where a mark goes, as the router's `Link` takes it: `{ to: "/items", search: { query: "state:doing" } }`. */
type MarkLink = Pick<LinkProps, "hash" | "params" | "search" | "to">;

/** What choosing a mark does: follow `link`, else call `onSelect`; neither leaves it a picture. */
interface MarkTarget {
  readonly link?: MarkLink | undefined;
  readonly onSelect?: (() => void) | undefined;
}

/** The tones a mark takes: the chart's categorical colours in their fixed order, the status colours, which mean
 * "look here", a neutral grey and the faint grey of a track. */
const tones = [
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "chart-6",
  "chart-7",
  "chart-8",
  "info",
  "success",
  "warning",
  "destructive",
  "neutral",
  "muted",
] as const;

type Tone = (typeof tones)[number];

/** The categorical tone of series `index`, in the fixed order, never cycled past the eighth. */
function seriesTone(index: number): Tone {
  const categorical = tones.slice(0, tones.indexOf("chart-8") + 1);
  return categorical[Math.min(index, categorical.length - 1)] ?? "chart-1";
}

/** Whether a target makes its mark something to choose. */
function chosen(target: MarkTarget | undefined): boolean {
  return target?.link !== undefined || target?.onSelect !== undefined;
}

/** Each workflow stage's tone, wherever work is drawn by stage: To do, Doing, In review, Done. */
const stageTones = {
  doing: "info",
  done: "success",
  review: "chart-7",
  todo: "neutral",
} as const satisfies Readonly<Record<string, Tone>>;

export { chosen, seriesTone, stageTones, tones, type MarkLink, type MarkTarget, type Tone };
