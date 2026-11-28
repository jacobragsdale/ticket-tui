/* A chart's mark as an element: a mark that counts rows opens them, so one given a link is the router's Link, one
 * given an onSelect a button, each with a focus ring, and one with neither a plain span; every one carries its exact
 * value in its title. */

import { cn } from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import type { MarkTarget } from "#components/viz/tones.ts";

const markLook =
  "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

/** A mark: a link when its target has one, a button when it has `onSelect`, else a plain span; its title gives its
 * exact value and, when it is chosen, its name. */
function Mark({
  target,
  title,
  className,
  named = false,
  children,
}: {
  readonly target: MarkTarget | undefined;
  readonly title: string;
  /** Whether its content names it, as a tile's text does; else its title is its accessible name too. */
  readonly named?: boolean;
  readonly className?: string | undefined;
  readonly children?: ReactNode;
}): ReactElement {
  if (target?.link !== undefined) {
    return (
      <Link
        {...target.link}
        title={title}
        aria-label={named ? undefined : title}
        className={cn(markLook, className)}
      >
        {children}
      </Link>
    );
  }
  const { onSelect } = target ?? {};
  if (onSelect !== undefined) {
    return (
      <button
        type="button"
        title={title}
        aria-label={named ? undefined : title}
        className={cn(markLook, "cursor-pointer", className)}
        onClick={onSelect}
      >
        {children}
      </button>
    );
  }
  return (
    <span title={title} className={className}>
      {children}
    </span>
  );
}

export { Mark };
