/* The strip above Team's board: the team's figures, never a person's. Work in progress, in review (and how much of
 * that waits on reviewers' votes), blocked, gone quiet, unowned in the sprint, and finished in the last three days.
 * Each tile opens the rows it counts on Items. */

import { Num } from "@basis/ui";
import type { ReactElement } from "react";

import { itemsSearch } from "#board/filters.ts";
import type { Figure, TeamSummary as Summary } from "#board/team-board.ts";
import { doneShownFor } from "#board/team-board.ts";
import { Stat } from "#components/viz/stat.tsx";
import type { StatTone } from "#components/viz/stat.tsx";

function Tile({
  label,
  figure,
  sub,
  tone,
}: {
  readonly label: string;
  readonly figure: Figure;
  readonly sub?: string | undefined;
  readonly tone?: StatTone | undefined;
}): ReactElement {
  return (
    <Stat
      label={label}
      value={<Num value={figure.count} decimals={0} />}
      sub={sub}
      tone={figure.count > 0 ? tone : undefined}
      title={`Open the ${String(figure.count)} on Items`}
      target={{ link: { search: itemsSearch(figure.query, figure.finished), to: "/items" } }}
    />
  );
}

function TeamSummary({ summary }: { readonly summary: Summary }): ReactElement {
  return (
    <section
      aria-label="The team's figures"
      className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6"
    >
      <Tile label="In progress" figure={summary.inProgress} sub="started, not finished" />
      <Tile
        label="In review"
        figure={summary.review}
        sub={`${String(summary.waitingVotes.count)} waiting on votes`}
      />
      <Tile
        label="Blocked"
        figure={summary.blocked}
        tone="destructive"
        sub="open, tagged blocked"
      />
      <Tile label="Quiet" figure={summary.quiet} tone="warning" sub="nothing for 5 working days" />
      <Tile
        label="Unowned in the sprint"
        figure={summary.unowned}
        tone="warning"
        sub="open, nobody assigned"
      />
      <Tile
        label="Finished"
        figure={summary.finished}
        sub={`in the last ${String(doneShownFor)} days`}
      />
    </section>
  );
}

export { TeamSummary };
