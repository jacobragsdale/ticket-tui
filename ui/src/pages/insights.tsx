/* Insights: the team's flow as charts, never a person's. How long work takes (cycle-time percentiles and their
 * histogram), how much finishes and starts each week, how the work has flowed over the last 30 working days, how old
 * the work in progress is against the same percentiles, the exceptions a manager asks about, and where the open work
 * sits by area, type and sprint. Every tile, column and bar opens the items it counts on Items. */

import { Page } from "@basis/ui";
import { getRouteApi } from "@tanstack/react-router";
import type { ReactElement } from "react";

import { useInsights } from "#board/insights.ts";
import { useBoard } from "#board/store.ts";
import { AgeNow, CumulativeFlow, CycleTime, Throughput } from "#components/insights-flow.tsx";
import { Breakdowns, Exceptions, HeadlineTiles } from "#components/insights-open.tsx";

const route = getRouteApi("/insights");

function InsightsPage(): ReactElement {
  const search = route.useSearch();
  const { snapshot } = useBoard();
  const insights = useInsights(snapshot?.seq);
  return (
    <Page
      title="Insights"
      description="The team's flow: every figure the team's, every mark its items."
    >
      {snapshot === undefined || insights === undefined ? null : (
        <div className="flex flex-col gap-3">
          <HeadlineTiles insights={insights} />
          <div className="grid gap-3 lg:grid-cols-2">
            <Throughput insights={insights} compare={search.compare} />
            <CycleTime insights={insights} />
            <CumulativeFlow insights={insights} />
            <AgeNow insights={insights} rows={snapshot.rows} />
            <Exceptions insights={insights} />
            <Breakdowns snapshot={snapshot} />
          </div>
        </div>
      )}
    </Page>
  );
}

export { InsightsPage };
