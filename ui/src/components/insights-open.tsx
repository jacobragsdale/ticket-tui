/* Insights' figures and its picture of open work: the headline tiles (cycle-time percentiles, work in progress now,
 * finished last week against the weeks before), the four exceptions a manager asks about (past P85, carried two
 * sprints, unowned in the sprint, quiet), and open work broken down by area, by type and by where it is planned. Every
 * tile and bar opens its rows on Items. */

import { Num } from "@basis/ui";
import type { ReactElement } from "react";

import type { InsightsOutput, SnapshotOutput } from "#api/client.ts";
import { cycleIds, idsTarget, lastWeek, sharesBy, sharesBySprint } from "#board/insights.ts";
import type { Share } from "#board/insights.ts";
import { itemsSearch } from "#board/filters.ts";
import { InsightsPanel } from "#components/insights-panel.tsx";
import { BarList } from "#components/viz/bar-list.tsx";
import { Stat } from "#components/viz/stat.tsx";
import { shortDay, dayOf } from "#components/viz/scale.ts";

function Percentile({
  label,
  days,
  share,
  insights,
}: {
  readonly label: string;
  readonly days: number | null;
  readonly share: string;
  readonly insights: InsightsOutput;
}): ReactElement {
  if (days === null) {
    return <Stat label={`Cycle time ${label}`} value="—" sub="too few finished yet" />;
  }
  const ids = cycleIds(insights.cycle, 0, days);
  // The histogram's last bar holds every cycle time from its days up, so a percentile there opens the whole bar.
  const capped = days >= (insights.cycle.at(-1)?.days ?? Number.POSITIVE_INFINITY);
  return (
    <Stat
      label={`Cycle time ${label}`}
      value={
        <>
          <Num value={days} decimals={0} />{" "}
          <span className="text-sm font-normal">working days</span>
        </>
      }
      sub={`${share} finished within it`}
      title={
        capped
          ? `Open the ${String(ids.length)} finished, those of ${String(insights.cycle.at(-1)?.days)} working days and more counted together`
          : `Open the ${String(ids.length)} finished within ${String(days)} working days`
      }
      target={idsTarget(ids)}
    />
  );
}

function HeadlineTiles({ insights }: { readonly insights: InsightsOutput }): ReactElement {
  const { week, average } = lastWeek(insights.throughput);
  return (
    <section
      aria-label="Headline figures"
      className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
    >
      <Percentile label="P50" days={insights.cycleP50} share="half" insights={insights} />
      <Percentile label="P70" days={insights.cycleP70} share="7 in 10" insights={insights} />
      <Percentile label="P85" days={insights.cycleP85} share="85 in 100" insights={insights} />
      <Stat
        label="In progress now"
        value={<Num value={insights.inProgress} decimals={0} />}
        sub="started, not finished"
        title={`Open the ${String(insights.inProgress)} in progress`}
        target={{ link: { search: itemsSearch("is:started"), to: "/items" } }}
      />
      <Stat
        label="Finished last week"
        value={<Num value={week?.finished ?? 0} decimals={0} />}
        sub={
          average === undefined ? undefined : (
            <span>
              against <Num value={average} decimals={1} /> a week before it
            </span>
          )
        }
        title={
          week === undefined
            ? undefined
            : `Open what finished the week of ${shortDay(dayOf(week.start))}`
        }
        target={idsTarget(week?.finishedIds ?? [])}
      />
    </section>
  );
}

function Exception({
  label,
  ids,
  sub,
}: {
  readonly label: string;
  readonly ids: readonly number[];
  readonly sub: string;
}): ReactElement {
  return (
    <Stat
      label={label}
      value={<Num value={ids.length} decimals={0} />}
      sub={sub}
      tone={ids.length > 0 ? "warning" : undefined}
      title={`Open the ${String(ids.length)}`}
      target={idsTarget(ids)}
    />
  );
}

function Exceptions({ insights }: { readonly insights: InsightsOutput }): ReactElement {
  return (
    <InsightsPanel title="Exceptions" className="lg:col-span-2">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Exception
          label="Older than P85"
          ids={insights.pastP85}
          sub="in progress longer than most work takes"
        />
        <Exception
          label="Carried 2+ sprints"
          ids={insights.carriedTwice}
          sub="in this sprint, carried twice or more"
        />
        <Exception label="Unowned in the sprint" ids={insights.unowned} sub="nobody assigned" />
        <Exception label="Quiet" ids={insights.quiet} sub="nothing for 5 working days" />
      </div>
    </InsightsPanel>
  );
}

function Shares({
  title,
  label,
  shares,
}: {
  readonly title: string;
  readonly label: string;
  readonly shares: readonly Share[];
}): ReactElement {
  return (
    <InsightsPanel title={title}>
      {shares.length === 0 ? (
        <p className="text-sm text-muted-foreground">No open work.</p>
      ) : (
        <BarList
          label={label}
          unit="items"
          rows={shares.map((share) => ({
            key: share.key,
            label: share.label,
            target: { link: { search: itemsSearch(share.query), to: "/items" } },
            value: share.count,
          }))}
        />
      )}
    </InsightsPanel>
  );
}

function Breakdowns({ snapshot }: { readonly snapshot: SnapshotOutput }): ReactElement {
  return (
    <div className="grid gap-3 lg:col-span-2 lg:grid-cols-3">
      <Shares
        title="Open by area"
        label="Open work by area"
        shares={sharesBy(snapshot.rows, "area")}
      />
      <Shares
        title="Open by type"
        label="Open work by type"
        shares={sharesBy(snapshot.rows, "type")}
      />
      <Shares
        title="Open by sprint"
        label="Open work by where it is planned"
        shares={sharesBySprint(snapshot)}
      />
    </div>
  );
}

export { Breakdowns, Exceptions, HeadlineTiles };
