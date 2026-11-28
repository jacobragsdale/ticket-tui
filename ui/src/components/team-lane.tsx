/* A Team lane's header: the person at a glance. Their name, then two small meters, work in progress against the soft
 * limit (amber past it, never enforced) and today's hours against what the day requires (when a time system is set
 * up), then counts that are links: what has gone quiet, what is blocked, and their entries on the Attention list. */

import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import type { MarkLink } from "#components/viz/tones.ts";

import { itemsSearch } from "#board/filters.ts";
import type { LaneFigures } from "#board/team-board.ts";
import { personQueries } from "#board/team-board.ts";
import { PersonLink } from "#components/links.tsx";
import { Meter } from "#components/viz/meter.tsx";

/** A count as a quiet link, its tone saying "look here" only when there is something to look at. */
const countLooks = {
  destructive: "text-destructive underline-offset-2 hover:underline",
  muted: "text-muted-foreground underline-offset-2 hover:underline",
  warning: "text-warning underline-offset-2 hover:underline",
} as const;

function CountLink({
  count,
  tone,
  title,
  children,
  link,
}: {
  readonly count: number;
  readonly tone: keyof typeof countLooks;
  readonly title: string;
  readonly children: ReactNode;
  readonly link: MarkLink;
}): ReactElement | null {
  if (count === 0) {
    return null;
  }
  return (
    <Link {...link} title={title} className="inline-flex min-h-7 items-center">
      <span className={countLooks[tone]}>{children}</span>
    </Link>
  );
}

/** A meter with its short name before it, the names lined up down the header. */
function Row({
  name,
  children,
}: {
  readonly name: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <span className="flex items-center gap-2">
      <span className="w-10 shrink-0">{name}</span>
      {children}
    </span>
  );
}

interface TeamLaneProps {
  readonly name: string;
  readonly figures: LaneFigures;
  readonly limit: number;
  /** Today's hours, or none when no time system is set up or the day requires none. */
  readonly hours: { readonly logged: number; readonly required: number } | undefined;
  /** Their open Attention entries, and the first one's key, which opens it there. */
  readonly attention: { readonly count: number; readonly first: string | undefined };
}

function TeamLane({ name, figures, limit, hours, attention }: TeamLaneProps): ReactElement {
  const queries = personQueries(name);
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <PersonLink name={name} />
      <span className="flex flex-col text-xs text-muted-foreground">
        <Row name="WIP">
          <Meter
            value={figures.wip}
            limit={limit}
            size="xs"
            label={`${name}, in progress against the soft limit`}
            target={{ link: { search: itemsSearch(queries.wip), to: "/items" } }}
          />
        </Row>
        {hours === undefined ? null : (
          <Row name="Today">
            <Meter
              value={hours.logged}
              limit={hours.required}
              unit="h"
              size="xs"
              tone="neutral"
              label={`${name}, hours logged today against the day`}
              target={{ link: { search: { tab: "team" }, to: "/hours" } }}
            />
          </Row>
        )}
      </span>
      <span className="flex flex-wrap gap-x-2 text-xs tabular-nums">
        <CountLink
          count={figures.quiet}
          tone="warning"
          title={`${name}'s work in progress gone quiet`}
          link={{ search: itemsSearch(queries.quiet), to: "/items" }}
        >
          {figures.quiet} quiet
        </CountLink>
        <CountLink
          count={figures.blocked}
          tone="destructive"
          title={`${name}'s blocked work`}
          link={{ search: itemsSearch(queries.blocked), to: "/items" }}
        >
          {figures.blocked} blocked
        </CountLink>
        <CountLink
          count={attention.count}
          tone="muted"
          title={`${name}'s open entries on the Attention list`}
          link={{
            search: {
              person: name,
              ...(attention.first === undefined ? {} : { entry: attention.first }),
            },
            to: "/attention",
          }}
        >
          {attention.count} to discuss
        </CountLink>
      </span>
    </span>
  );
}

export { TeamLane, type TeamLaneProps };
