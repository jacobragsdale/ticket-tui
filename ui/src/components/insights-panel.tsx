/* Team's insights: the team's flow on one panel, never a person's. How long work takes from start to finish (the
 * percentiles the age bands use), what finished each of the last six weeks, how much is in progress, and the
 * exceptions behind them, each a link to its rows on Items. */

import { ButtonLink, StatCard } from "@basis/ui";
import type { ReactElement } from "react";

import type { InsightsOutput } from "#api/client.ts";
import { itemsHref } from "#board/insights.ts";

function Exception({
  label,
  ids,
}: {
  readonly label: string;
  readonly ids: readonly number[];
}): ReactElement {
  if (ids.length === 0) {
    return <span className="text-sm text-muted-foreground">{label}: none</span>;
  }
  return (
    <ButtonLink variant="outline" size="sm" href={itemsHref(ids)}>
      {label}: {ids.length}
    </ButtonLink>
  );
}

function cycleText(insights: InsightsOutput): string {
  if (insights.cycleP50 === null) {
    return "too few finished";
  }
  return `${String(insights.cycleP50)} / ${String(insights.cycleP70)} / ${String(insights.cycleP85)} d`;
}

function InsightsPanel({ insights }: { readonly insights: InsightsOutput }): ReactElement {
  const latest = insights.throughput.at(-1)?.finished ?? 0;
  return (
    <section aria-label="Insights" className="flex flex-col gap-3">
      <div className="grid grid-cols-3 gap-3">
        <StatCard
          label="Cycle time p50 / p70 / p85"
          value={cycleText(insights)}
          footnote={`over ${String(insights.finishedCounted)} finished in half a year`}
        />
        <StatCard
          label="Finished this week"
          value={latest}
          trend={insights.throughput.map((week) => week.finished)}
          trendLabel="Finished each week, the last six"
          footnote="the last six weeks under it"
        />
        <StatCard label="In progress" value={insights.inProgress} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Exception label="Older than p85" ids={insights.pastP85} />
        <Exception label="Carried 2+" ids={insights.carriedTwice} />
        <Exception label="Unowned in the sprint" ids={insights.unowned} />
        <Exception label="Quiet" ids={insights.quiet} />
      </div>
    </section>
  );
}

export { InsightsPanel };
