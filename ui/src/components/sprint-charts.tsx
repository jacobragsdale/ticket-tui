/* The picture of a sprint: its burn-up, scope and done by working day against a dashed ideal from nothing at the start
 * to today's scope at the finish, with today marked while it runs; its work by state, the share done beside it; and
 * its scope as planned, added after the start and carried in, carried twice or more called out, with what was
 * removed as a figure of its own. Every segment and figure opens its list under the page, through the `list`
 * parameter, so Back returns to the figure before. */

import { Pct, defaultZone } from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { SprintOutput } from "#api/client.ts";
import {
  dayWords,
  doneShare,
  idealLine,
  idsOf,
  sprintListLabels,
  stateLists,
  todayMark,
} from "#board/sprint.ts";
import type { SprintList, StateList } from "#board/sprint.ts";
import { Legend } from "#components/viz/legend.tsx";
import { LineChart } from "#components/viz/line-chart.tsx";
import { SegmentBar } from "#components/viz/segment-bar.tsx";
import type { Tone } from "#components/viz/tones.ts";

const sectionLabel = "text-xs font-medium tracking-wide text-muted-foreground uppercase";

/** Where a figure goes: the same sprint, its list open below, nobody's work singled out. */
function listTarget(sprint: SprintOutput, list: SprintList) {
  return { link: { search: { list, path: sprint.path }, to: "/sprint" as const } };
}

function Burnup({ sprint }: { readonly sprint: SprintOutput }): ReactElement {
  const ideal = idealLine(sprint);
  if (sprint.start === null || sprint.finish === null) {
    return (
      <p className="text-sm text-muted-foreground">
        This sprint has no dates, so it has no burn-up.
      </p>
    );
  }
  if (sprint.burnup.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        The burn-up starts on {dayWords(sprint.start)}.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <LineChart
        className="h-64"
        label={`${sprint.name} burn-up`}
        today={todayMark(sprint, Temporal.Now.plainDateISO(defaultZone))}
        ideal={ideal === undefined ? undefined : { ...ideal, label: "Even pace" }}
        series={[
          {
            key: "scope",
            label: "Scope",
            points: sprint.burnup.map((day) => ({ date: day.date, value: day.scope })),
            tone: "neutral",
          },
          {
            key: "done",
            label: "Done",
            points: sprint.burnup.map((day) => ({ date: day.date, value: day.done })),
            tone: "success",
          },
        ]}
      />
      {sprint.bucket === "past" ? (
        <p className="text-xs text-muted-foreground">
          As it stood on {dayWords(sprint.finish)}: work moved out or finished since is counted as
          it was then, so the last point can differ from the figures beside it.
        </p>
      ) : null}
    </div>
  );
}

const stateTones: Readonly<Record<StateList, Tone>> = {
  doing: "info",
  done: "success",
  review: "chart-7",
  todo: "neutral",
};

/** The share of a bar under which a segment is too narrow to be a 24 px target, even on a phone, and stays a
 * picture; its legend entry still opens its list. */
const narrowShare = 0.1;

interface Part {
  readonly key: SprintList;
  readonly label: string;
  readonly tone: Tone;
  readonly value: number;
}

/** A bar of parts and its legend, each part opening its list: the bar's segments when wide enough, every legend
 * entry always. `zeros` keeps parts at nothing in the legend. */
function Split({
  sprint,
  label,
  parts,
  zeros,
}: {
  readonly sprint: SprintOutput;
  readonly label: string;
  readonly parts: readonly Part[];
  readonly zeros: boolean;
}): ReactElement {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  return (
    <div className="flex flex-col gap-1">
      <SegmentBar
        label={label}
        legend={false}
        segments={parts.map((part) => ({
          key: part.key,
          label: part.label,
          target: part.value >= total * narrowShare ? listTarget(sprint, part.key) : undefined,
          tone: part.tone,
          value: part.value,
        }))}
      />
      <Legend
        items={parts
          .filter((part) => zeros || part.value > 0)
          .map((part) => ({
            key: part.key,
            label: part.label,
            target: listTarget(sprint, part.key),
            tone: part.tone,
            value: part.value,
          }))}
      />
    </div>
  );
}

function States({ sprint }: { readonly sprint: SprintOutput }): ReactElement {
  const share = doneShare(sprint);
  return (
    <section aria-labelledby="sprint-state" className="flex flex-col gap-1">
      <h2 id="sprint-state" className="flex items-baseline gap-2">
        <span className={sectionLabel}>State</span>
        {share === undefined ? null : (
          <span className="text-xs text-muted-foreground">
            <Pct value={share} decimals={0} /> done
          </span>
        )}
      </h2>
      <Split
        sprint={sprint}
        label={`${sprint.name} by state`}
        zeros
        parts={stateLists.map((list) => ({
          key: list,
          label: sprintListLabels[list],
          tone: stateTones[list],
          value: idsOf(sprint, list).length,
        }))}
      />
    </section>
  );
}

/** A figure in words beside the bar, a link to its list: "Removed 2". */
function Figure({
  sprint,
  list,
  label,
  warn = false,
}: {
  readonly sprint: SprintOutput;
  readonly list: SprintList;
  readonly label: string;
  readonly warn?: boolean;
}): ReactElement {
  const count = idsOf(sprint, list).length;
  return (
    <Link
      to="/sprint"
      search={{ list, path: sprint.path }}
      className="inline-flex min-h-6 items-center gap-1 rounded-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
    >
      {label}
      <span
        className={
          warn && count > 0
            ? "font-medium text-warning tabular-nums"
            : "font-medium text-foreground tabular-nums"
        }
      >
        {count}
      </span>
    </Link>
  );
}

function Scope({ sprint }: { readonly sprint: SprintOutput }): ReactElement {
  const parts: readonly { key: SprintList; label: string; tone: Tone }[] = [
    { key: "plannedNew", label: "Planned", tone: "chart-1" },
    { key: "addedNew", label: "Added after start", tone: "chart-3" },
    { key: "carriedOnce", label: "Carried over once", tone: "chart-5" },
    { key: "carriedTwice", label: "Carried 2+", tone: "warning" },
  ];
  return (
    <section aria-labelledby="sprint-scope" className="flex flex-col gap-1">
      <h2 id="sprint-scope" className={sectionLabel}>
        Scope
      </h2>
      <Split
        sprint={sprint}
        label={`${sprint.name} scope`}
        zeros={false}
        parts={parts.map((part) => ({
          key: part.key,
          label: part.label,
          tone: part.tone,
          value: idsOf(sprint, part.key).length,
        }))}
      />
      <p className="flex flex-wrap gap-x-3 text-xs">
        <Figure sprint={sprint} list="planned" label="In at the start" />
        <Figure sprint={sprint} list="removed" label="Removed" warn />
      </p>
    </section>
  );
}

function SprintCharts({ sprint }: { readonly sprint: SprintOutput }): ReactElement {
  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <section
        aria-labelledby="sprint-burnup"
        className="flex min-w-0 flex-col gap-2 lg:col-span-3"
      >
        <h2 id="sprint-burnup" className={sectionLabel}>
          Burn-up
        </h2>
        <Burnup sprint={sprint} />
      </section>
      <div className="flex min-w-0 flex-col gap-5 lg:col-span-2">
        <States sprint={sprint} />
        <Scope sprint={sprint} />
      </div>
    </div>
  );
}

export { SprintCharts };
