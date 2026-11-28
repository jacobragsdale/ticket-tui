/* Attention's summary, which is also its filter: how many entries each reason holds, as bars, a click narrowing the
 * list to that reason and a second clearing it; the people with their counts, as chips that do the same; which
 * entries show, open, snoozed or acknowledged; and what groups the list. Every choice is in the address. */

import { Avatar, AvatarFallback, Button, ToggleGroup, ToggleGroupItem, XIcon } from "@basis/ui";
import { useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { AttentionEntryOutput } from "#api/client.ts";
import { personCounts, reasonCounts, reasonLabels, statusCounts } from "#board/attention.ts";
import type { AttentionFilter, Reason } from "#board/attention.ts";
import type { AttentionSearch } from "#board/page-search.ts";
import { initials } from "#board/rows.ts";
import { BarList } from "#components/viz/bar-list.tsx";

const sectionLabel = "text-xs font-medium tracking-wide text-muted-foreground uppercase";

/** Changes the address's filters, keeping the rest and dropping the chosen entry, which the new list may not hold. */
function useFilterChange(): (change: Partial<AttentionSearch>) => void {
  const navigate = useNavigate({ from: "/attention" });
  return (change) => {
    navigate({ search: (before) => ({ ...before, ...change, entry: undefined }) }).catch(
      reportError,
    );
  };
}

function Reasons({
  entries,
  filter,
}: {
  readonly entries: readonly AttentionEntryOutput[];
  readonly filter: AttentionFilter;
}): ReactElement {
  const change = useFilterChange();
  const counts = reasonCounts(entries, filter).filter(
    (entry) => entry.count > 0 || entry.reason === filter.reason,
  );
  const pick = (reason: Reason): void => {
    change({ reason: filter.reason === reason ? undefined : reason });
  };
  return (
    <section aria-labelledby="attention-reasons" className="flex min-w-0 flex-col gap-1">
      <h2 id="attention-reasons" className={sectionLabel}>
        By reason
      </h2>
      {counts.length === 0 ? (
        <p className="text-sm text-muted-foreground">None.</p>
      ) : (
        <BarList
          label="Entries by reason"
          tone="neutral"
          rows={counts.map((entry) => ({
            key: entry.reason,
            label: (
              <span className={entry.reason === filter.reason ? "font-medium" : undefined}>
                {reasonLabels[entry.reason]}
              </span>
            ),
            name: reasonLabels[entry.reason],
            target: {
              onSelect: () => {
                pick(entry.reason);
              },
            },
            tone: entry.reason === filter.reason ? "info" : "neutral",
            value: entry.count,
          }))}
        />
      )}
    </section>
  );
}

function People({
  entries,
  filter,
}: {
  readonly entries: readonly AttentionEntryOutput[];
  readonly filter: AttentionFilter;
}): ReactElement {
  const change = useFilterChange();
  const counted = personCounts(entries, filter);
  // The person filtered by keeps their chip at nothing, so the filter can be cleared where it was set.
  const people =
    filter.person === undefined || counted.some((entry) => entry.person === filter.person)
      ? counted
      : [...counted, { count: 0, person: filter.person }];
  return (
    <section aria-labelledby="attention-people" className="flex min-w-0 flex-col gap-2">
      <h2 id="attention-people" className={sectionLabel}>
        By person
      </h2>
      <ul className="flex flex-wrap gap-1.5">
        {people.map(({ person, count }) => (
          <li key={person}>
            <Button
              variant={filter.person === person ? "secondary" : "outline"}
              size="sm"
              aria-pressed={filter.person === person}
              onClick={() => {
                change({ person: filter.person === person ? undefined : person });
              }}
            >
              {person === "Unassigned" ? null : (
                <Avatar size="sm" aria-hidden>
                  <AvatarFallback>{initials(person)}</AvatarFallback>
                </Avatar>
              )}
              {person}
              <span className="text-muted-foreground tabular-nums">{count}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

const statusWords = { acked: "Acknowledged", open: "Open", snoozed: "Snoozed" } as const;

function Controls({
  entries,
  filter,
  group,
}: {
  readonly entries: readonly AttentionEntryOutput[];
  readonly filter: AttentionFilter;
  readonly group: "person" | "reason";
}): ReactElement {
  const change = useFilterChange();
  const counts = statusCounts(entries);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <ToggleGroup
        aria-label="Show"
        variant="outline"
        size="sm"
        value={[filter.status ?? "open"]}
        onValueChange={(value) => {
          const [next] = value;
          change({ status: next === "snoozed" || next === "acked" ? next : undefined });
        }}
      >
        {(["open", "snoozed", "acked"] as const).map((status) => (
          <ToggleGroupItem key={status} value={status}>
            {statusWords[status]}{" "}
            <span className="text-muted-foreground tabular-nums">{counts[status]}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ToggleGroup
        aria-label="Group by"
        variant="outline"
        size="sm"
        value={[group]}
        onValueChange={(value) => {
          change({ group: value[0] === "reason" ? "reason" : undefined });
        }}
      >
        <ToggleGroupItem value="person">By person</ToggleGroupItem>
        <ToggleGroupItem value="reason">By reason</ToggleGroupItem>
      </ToggleGroup>
      {filter.reason === undefined && filter.person === undefined ? null : (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            change({ person: undefined, reason: undefined });
          }}
        >
          <XIcon data-icon="inline-start" />
          Clear filters
        </Button>
      )}
    </div>
  );
}

function AttentionSummary({
  entries,
  filter,
  group,
}: {
  readonly entries: readonly AttentionEntryOutput[];
  readonly filter: AttentionFilter;
  readonly group: "person" | "reason";
}): ReactElement {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-6 xl:grid-cols-2">
        <Reasons entries={entries} filter={filter} />
        <People entries={entries} filter={filter} />
      </div>
      <Controls entries={entries} filter={filter} group={group} />
    </div>
  );
}

export { AttentionSummary };
