/* The top of a person's page: their initials large, the ways on from them (their items, their entries on Attention,
 * walking their work one item at a time on Items, the sprint's load), and the people either side in the roster, so a
 * stand-up can walk the team. */

import { Avatar, AvatarFallback, ButtonLink, ChevronLeftIcon, ChevronRightIcon } from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";

import { itemsSearch } from "#board/filters.ts";
import { neighbours } from "#board/people.ts";
import { initials } from "#board/rows.ts";
import { personQueries } from "#board/team-board.ts";

const nextStep = "inline-flex min-h-8 items-center text-sm underline-offset-2 hover:underline";

/** The people either side, as two buttons; the page's actions. */
function PersonWalk({
  roster,
  name,
}: {
  readonly roster: readonly string[];
  readonly name: string;
}): ReactElement {
  const { previous, next } = neighbours(roster, name);
  return (
    <span className="flex items-center gap-1">
      {previous === undefined ? null : (
        <ButtonLink
          variant="ghost"
          size="sm"
          aria-label={`Previous person: ${previous}`}
          render={<Link to="/people/$name" params={{ name: previous }} />}
        >
          <ChevronLeftIcon />
          <span className="hidden sm:inline">{previous}</span>
        </ButtonLink>
      )}
      {next === undefined ? null : (
        <ButtonLink
          variant="ghost"
          size="sm"
          aria-label={`Next person: ${next}`}
          render={<Link to="/people/$name" params={{ name: next }} />}
        >
          <span className="hidden sm:inline">{next}</span>
          <ChevronRightIcon />
        </ButtonLink>
      )}
    </span>
  );
}

function PersonHeader({
  name,
  me,
  firstOpen,
  firstEntry,
  inSprint,
}: {
  readonly name: string;
  readonly me: boolean;
  /** Their first open item, which walking their work starts at. */
  readonly firstOpen: number | undefined;
  /** Their first open Attention entry's key, which opens it there. */
  readonly firstEntry: string | undefined;
  /** Whether they hold work in the current sprint. */
  readonly inSprint: boolean;
}): ReactElement {
  const queries = personQueries(name);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Avatar size="lg" aria-hidden>
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
      <nav aria-label={`Ways on from ${name}`} className="flex flex-wrap gap-x-4 gap-y-1">
        <Link to="/items" search={itemsSearch(queries.open)} className={nextStep}>
          Their items
        </Link>
        <Link
          to="/items"
          search={{
            ...itemsSearch(queries.open),
            ...(firstOpen === undefined ? {} : { sel: firstOpen }),
          }}
          className={nextStep}
        >
          Walk their work
        </Link>
        <Link
          to="/attention"
          search={firstEntry === undefined ? {} : { entry: firstEntry }}
          className={nextStep}
        >
          In Attention
        </Link>
        {inSprint ? (
          <Link to="/sprint" className={nextStep}>
            Sprint load
          </Link>
        ) : null}
        {me ? (
          <Link to="/hours" className={nextStep}>
            My hours
          </Link>
        ) : (
          <Link to="/hours" search={{ tab: "team" }} className={nextStep}>
            Team hours
          </Link>
        )}
      </nav>
    </div>
  );
}

export { PersonHeader, PersonWalk };
