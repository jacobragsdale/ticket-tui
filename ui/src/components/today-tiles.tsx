/* Today's row of figures, each a tile that opens the list behind it: my work in progress against the soft limit, what
 * is blocked, what is new to me and what needs me (each a card further down the page), today's hours against the day
 * (left out when no time system is set up) and my share of the current sprint by stage. */

import { Num } from "@basis/ui";
import type { ReactElement } from "react";

import type { HoursOutput, SnapshotOutput, SprintOutput, TodayOutput } from "#api/client.ts";
import { itemsSearch } from "#board/filters.ts";
import { blockedCount, inProgress, sprintStages } from "#board/today-sections.ts";
import { Amount } from "#components/viz/amount.tsx";
import { Meter } from "#components/viz/meter.tsx";
import { SegmentBar } from "#components/viz/segment-bar.tsx";
import { Stat } from "#components/viz/stat.tsx";
import type { MarkTarget } from "#components/viz/tones.ts";

/** Scrolls the page's own column to one of its cards, and moves the focus to it. Only that column scrolls, never the
 * frame around it, as `scrollIntoView` would. */
function scrollTo(id: string): MarkTarget {
  return {
    onSelect: () => {
      const card = document.querySelector<HTMLElement>(`#${id}`);
      const column = card?.closest<HTMLElement>("[data-today-column]");
      if (card === null || card === undefined || column === null || column === undefined) {
        return;
      }
      column.scrollBy({
        top: card.getBoundingClientRect().top - column.getBoundingClientRect().top,
      });
      card.focus({ preventScroll: true });
    },
  };
}

function items(query: string): MarkTarget {
  return { link: { search: itemsSearch(query), to: "/items" } };
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

function WorkTiles({ snapshot }: { readonly snapshot: SnapshotOutput }): ReactElement {
  const doing = inProgress(snapshot);
  const blocked = blockedCount(snapshot);
  const limit = snapshot.settings.wipLimit;
  const over = limit > 0 && doing.count > limit;
  return (
    <>
      <Stat
        label="In progress"
        value={<Num value={doing.count} decimals={0} />}
        tone={over ? "warning" : undefined}
        title={`Open the ${plural(doing.count, "item", "items")} you have in progress in Items`}
        target={items(doing.query)}
        sub={
          limit > 0 ? (
            <Meter
              value={doing.count}
              limit={limit}
              label="In progress against the limit"
              size="xs"
              over="warning"
            />
          ) : undefined
        }
      />
      <Stat
        label="Blocked"
        value={<Num value={blocked.count} decimals={0} />}
        tone={blocked.count > 0 ? "destructive" : undefined}
        title={`Open the ${plural(blocked.count, "blocked item", "blocked items")} in Items`}
        target={items(blocked.query)}
        sub={blocked.count > 0 ? `tagged ${snapshot.settings.blockedTag}` : "nothing blocked"}
      />
    </>
  );
}

function QueueTiles({ today }: { readonly today: TodayOutput | undefined }): ReactElement {
  const fresh = today?.newToMe.length ?? 0;
  const needs = today?.needsMe ?? [];
  const reviews = needs.filter((entry) => entry.kind === "review").length;
  const failing = needs.filter((entry) => entry.kind === "failing").length;
  const changes = needs.filter((entry) => entry.kind === "changes").length;
  const needsWords = [
    reviews > 0 ? plural(reviews, "review", "reviews") : "",
    changes > 0 ? `${String(changes)} with changes asked` : "",
    failing > 0 ? `${String(failing)} failing` : "",
  ].filter((part) => part !== "");
  return (
    <>
      <Stat
        label="New to me"
        value={<Num value={fresh} decimals={0} />}
        tone={fresh > 0 ? "info" : undefined}
        title="Go to New to me"
        target={scrollTo("new-to-me")}
        sub={fresh > 0 ? "assigned since you last looked" : "all seen"}
      />
      <Stat
        label="Needs me"
        value={<Num value={needs.length} decimals={0} />}
        tone={failing + changes > 0 ? "warning" : undefined}
        title="Go to Needs me"
        target={scrollTo("needs-me")}
        sub={needsWords.length > 0 ? needsWords.join(", ") : "no pull request waiting"}
      />
    </>
  );
}

function HoursTile({ hours }: { readonly hours: HoursOutput | undefined }): ReactElement | null {
  if (hours?.configured !== true) {
    return null;
  }
  const day = hours.people[0]?.days.find((entry) => entry.date === hours.today);
  const required = day?.required ?? 0;
  const logged = day?.logged ?? 0;
  return (
    <Stat
      label="Hours today"
      value={
        <>
          <Amount value={logged} /> <span className="text-base text-muted-foreground">h</span>
        </>
      }
      title="Open My week in Hours"
      target={{ link: { to: "/hours" } }}
      sub={
        required > 0 ? (
          <Meter
            value={logged}
            limit={required}
            unit="h"
            label="Hours logged today against the day"
            tone={logged >= required ? "success" : "info"}
            size="xs"
          />
        ) : (
          "nothing due today"
        )
      }
    />
  );
}

function SprintTile({
  snapshot,
  sprint,
}: {
  readonly snapshot: SnapshotOutput;
  readonly sprint: SprintOutput | null | undefined;
}): ReactElement | null {
  if (sprint === null || sprint === undefined) {
    return null;
  }
  const stages = sprintStages(snapshot);
  const total = stages.todo + stages.doing + stages.review + stages.done;
  return (
    <Stat
      label={`My sprint · ${String(sprint.daysLeft)}d left`}
      value={
        <>
          <Num value={stages.done} decimals={0} />{" "}
          <span className="text-base text-muted-foreground">
            of <Num value={total} decimals={0} /> done
          </span>
        </>
      }
      title={`Open ${sprint.name}`}
      target={{ link: { search: { path: sprint.path }, to: "/sprint" } }}
      sub={
        <SegmentBar
          size="xs"
          label={`My work in ${sprint.name} by stage`}
          segments={[
            { key: "todo", label: "To do", tone: "neutral", value: stages.todo },
            { key: "doing", label: "Doing", tone: "info", value: stages.doing },
            { key: "review", label: "In review", tone: "chart-7", value: stages.review },
            { key: "done", label: "Done", tone: "success", value: stages.done },
          ]}
        />
      }
    />
  );
}

function TodayTiles({
  snapshot,
  today,
  hours,
  sprint,
}: {
  readonly snapshot: SnapshotOutput;
  readonly today: TodayOutput | undefined;
  readonly hours: HoursOutput | undefined;
  readonly sprint: SprintOutput | null | undefined;
}): ReactElement {
  return (
    <section
      aria-label="Figures"
      className="grid grid-cols-2 gap-3 @2xl:grid-cols-3 @4xl:grid-cols-6"
    >
      <WorkTiles snapshot={snapshot} />
      <QueueTiles today={today} />
      <HoursTile hours={hours} />
      <SprintTile snapshot={snapshot} sprint={sprint} />
    </section>
  );
}

export { TodayTiles };
