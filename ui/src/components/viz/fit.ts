/* What fits across a chart: its plot's width, measured as it changes, then how many x labels fit, and whether each
 * mark has the room a pointer needs (24px, WCAG 2.5.8) to be a link. Labels stay HTML at their own size whatever the
 * chart's width, so a narrow chart shows fewer rather than squeezing them; marks too close together to hit stay
 * pictures with their titles, or, in a histogram, gather into wider bins. */

import { useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";

/** The room one x label takes, in pixels: "24 Nov" at text-xs with air either side. */
const labelRoom = 56;
/** The room a mark needs between its centre and the next to be a target: 24px, the WCAG 2.2 minimum. */
const targetRoom = 24;
/** What a chart assumes before it is measured, or where nothing measures, as in a Node DOM: a desktop card's width. */
const assumedWidth = 640;

/** A ref for the chart's plot and its width in pixels, measured whenever it changes. */
function usePlotWidth<Plot extends HTMLElement>(): readonly [RefObject<Plot | null>, number] {
  const ref = useRef<Plot>(null);
  const [width, setWidth] = useState(assumedWidth);
  useLayoutEffect(() => {
    const element = ref.current;
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver((entries) => {
            const measured = entries[0]?.contentRect.width;
            if (measured !== undefined && measured > 0) {
              setWidth(measured);
            }
          });
    if (element !== null) {
      observer?.observe(element);
    }
    return () => {
      observer?.disconnect();
    };
  }, []);
  return [ref, width];
}

/** How many labels of `room` pixels fit across `width`: at least two, the first and the last. */
function labelsFit(width: number, room = labelRoom): number {
  return Math.max(2, Math.floor(width / room));
}

/** Whether `count` marks spread evenly across `width` each have room to be a target. */
function targetsFit(width: number, count: number): boolean {
  return count <= 1 || width / count >= targetRoom;
}

/** How many neighbouring buckets one bin must gather for `count` buckets across `width` to be targets: 1 when they
 * fit as they are. */
function binWidth(width: number, count: number): number {
  return targetsFit(width, count) ? 1 : Math.ceil((count * targetRoom) / Math.max(1, width));
}

export { binWidth, labelsFit, targetsFit, usePlotWidth };
