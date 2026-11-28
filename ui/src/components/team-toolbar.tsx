/* Team's controls, as one toolbar: the sprint the board shows (each with its dates), Hide done and Hide empty people
 * as toggles, the cards' density, and the way to the team's charts on Insights. Every choice is kept in the address. */

import {
  ButtonLink,
  ChartColumnIcon,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
} from "@basis/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { IterationOutput, SnapshotOutput } from "#api/client.ts";
import type { TeamSearch } from "#board/page-search.ts";
import { dayOf, shortDay } from "#components/viz/scale.ts";

/** The select's value for the current sprint, which the address leaves out. */
const current = "current";

/** A sprint as the select names it: `Sprint 24 · 23 Nov – 4 Dec`. */
function sprintLabel(iteration: IterationOutput): string {
  if (iteration.start === null || iteration.finish === null) {
    return iteration.name;
  }
  return `${iteration.name} · ${shortDay(dayOf(iteration.start))} – ${shortDay(dayOf(iteration.finish))}`;
}

function currentPath(snapshot: SnapshotOutput): string | undefined {
  return snapshot.iterations.find((iteration) => iteration.bucket === "current")?.path;
}

/** The sprints offered: the current one first, by that name and not again among the rest, every sprint, and each
 * dated sprint, newest first. */
function sprintItems(snapshot: SnapshotOutput): Readonly<Record<string, string>> {
  const now = snapshot.iterations.find((iteration) => iteration.bucket === "current");
  return {
    [current]: now === undefined ? "Current sprint" : `Current: ${sprintLabel(now)}`,
    all: "Every sprint",
    ...Object.fromEntries(
      snapshot.iterations
        .filter(
          (iteration) =>
            iteration.bucket !== "backlog" && iteration.bucket !== null && iteration !== now,
        )
        .toReversed()
        .map((iteration) => [iteration.path, sprintLabel(iteration)]),
    ),
  };
}

function TeamToolbar({
  snapshot,
  search,
}: {
  readonly snapshot: SnapshotOutput;
  readonly search: TeamSearch;
}): ReactElement {
  const navigate = useNavigate({ from: "/team" });
  const go = (change: Partial<TeamSearch>): void => {
    navigate({ search: (before) => ({ ...before, ...change }) }).catch(reportError);
  };
  const items = sprintItems(snapshot);
  // A link that names the current sprint's path (Sprint's "Team board for this sprint") is the current sprint.
  const sprint =
    search.sprint === undefined || search.sprint === "" || search.sprint === currentPath(snapshot)
      ? current
      : search.sprint;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        items={items}
        value={sprint}
        onValueChange={(value) => {
          go({ sprint: value === current || value === null ? undefined : value });
        }}
      >
        <SelectTrigger size="sm" aria-label="Sprint">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(items).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Toggle
        variant="outline"
        size="sm"
        pressed={search.hideDone ?? false}
        onPressedChange={(pressed) => {
          go({ hideDone: pressed ? true : undefined });
        }}
      >
        Hide done
      </Toggle>
      <Toggle
        variant="outline"
        size="sm"
        pressed={search.hideEmpty ?? false}
        onPressedChange={(pressed) => {
          go({ hideEmpty: pressed ? true : undefined });
        }}
      >
        Hide empty people
      </Toggle>
      <ToggleGroup
        aria-label="Card density"
        variant="outline"
        size="sm"
        value={[search.density ?? "comfortable"]}
        onValueChange={(value) => {
          go({ density: value[0] === "compact" ? "compact" : undefined });
        }}
      >
        <ToggleGroupItem value="comfortable">Full</ToggleGroupItem>
        <ToggleGroupItem value="compact">Compact</ToggleGroupItem>
      </ToggleGroup>
      <ButtonLink variant="ghost" size="sm" render={<Link to="/insights" />}>
        <ChartColumnIcon />
        Insights →
      </ButtonLink>
    </div>
  );
}

export { TeamToolbar };
