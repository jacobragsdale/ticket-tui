/* A person's figures, each a tile that opens the rows behind it: work in progress against the soft limit, in review,
 * the sprint's remaining work against their capacity (with their days off), quiet and blocked. Their own figures
 * only: nothing here compares them with anyone. */

import { Num } from "@basis/ui";
import type { ReactElement } from "react";

import type { PersonLoadOutput } from "#api/client.ts";
import { itemsSearch } from "#board/filters.ts";
import type { PersonLoad, PersonWords } from "#board/people.ts";
import { personQueries } from "#board/team-board.ts";
import { Meter } from "#components/viz/meter.tsx";
import { Stat } from "#components/viz/stat.tsx";

function items(query: string): {
  readonly link: { readonly search: ReturnType<typeof itemsSearch>; readonly to: "/items" };
} {
  return { link: { search: itemsSearch(query), to: "/items" } };
}

function SprintLoad({ sprint }: { readonly sprint: PersonLoadOutput | null }): ReactElement {
  if (sprint === null) {
    return <Stat label="Sprint load" value="—" sub="no work in the current sprint" />;
  }
  const { remaining, capacity, daysOff } = sprint;
  const off = daysOff === 0 ? "" : `, ${String(daysOff)} ${daysOff === 1 ? "day" : "days"} off`;
  return (
    <Stat
      label="Sprint load"
      value={
        <span>
          <Num value={remaining} decimals={0} /> <span className="text-sm font-normal">h left</span>
        </span>
      }
      tone={capacity !== null && remaining > capacity ? "warning" : undefined}
      sub={
        capacity === null ? (
          `no capacity set${off}`
        ) : (
          <span className="flex w-full items-center gap-2">
            <Meter
              value={remaining}
              limit={capacity}
              unit="h"
              size="xs"
              label="Remaining work against capacity"
            />
            {off === "" ? null : <span className="shrink-0">{off.slice(2)}</span>}
          </span>
        )
      }
      title="Open the sprint's people"
      target={{ link: { to: "/sprint" } }}
    />
  );
}

function PersonFigures({
  name,
  words,
  load,
  limit,
  sprint,
}: {
  readonly name: string;
  readonly words: PersonWords;
  readonly load: PersonLoad;
  readonly limit: number;
  readonly sprint: PersonLoadOutput | null;
}): ReactElement {
  const queries = personQueries(name);
  return (
    <section
      aria-label={`${name}'s figures`}
      className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
    >
      <Stat
        label="In progress"
        value={<Num value={load.wip} decimals={0} />}
        tone={load.wip > limit ? "warning" : undefined}
        sub={
          <Meter
            value={load.wip}
            limit={limit}
            size="xs"
            label="In progress against the soft limit"
          />
        }
        title={`Open ${words.possessive} ${String(load.wip)} in progress`}
        target={items(queries.wip)}
      />
      <Stat
        label="In review"
        value={<Num value={load.review} decimals={0} />}
        sub="a pull request open"
        title={`Open ${words.possessive} ${String(load.review)} in review`}
        target={items(queries.review)}
      />
      <SprintLoad sprint={sprint} />
      <Stat
        label="Quiet"
        value={<Num value={load.quiet} decimals={0} />}
        tone={load.quiet > 0 ? "warning" : undefined}
        sub="nothing for 5 working days"
        title={`Open ${words.possessive} ${String(load.quiet)} gone quiet`}
        target={items(queries.quiet)}
      />
      <Stat
        label="Blocked"
        value={<Num value={load.blocked} decimals={0} />}
        tone={load.blocked > 0 ? "destructive" : undefined}
        sub="open, tagged blocked"
        title={`Open ${words.possessive} ${String(load.blocked)} blocked`}
        target={items(queries.blocked)}
      />
    </section>
  );
}

export { PersonFigures };
