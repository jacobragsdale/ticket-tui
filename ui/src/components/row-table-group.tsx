/* A row table's group heading: a button that folds the group, its name as a link of its kind (a person, a sprint, or
 * Items filtered by the value), its count, an optional note, and at its end the group's remaining hours, when any of
 * its rows have them, and a bar of its rows by workflow column. */

import { Button, ChevronDownIcon, ChevronRightIcon, Num } from "@basis/ui";
import { sumPrecise } from "@basis/ui/numbers";
import type { ReactElement, ReactNode } from "react";

import type { RowOutput } from "#api/client.ts";
import { columnOf, workflow } from "#board/rows.ts";
import type { Grouping } from "#board/rows.ts";
import { FilterLink, ItemLink, PersonLink, SprintLink } from "#components/links.tsx";
import { SegmentBar } from "#components/signals.tsx";

/** The heading of a group the table made, as a link of its kind. */
function GroupName({
  grouping,
  name,
  sample,
}: {
  readonly grouping: Grouping;
  readonly name: string;
  readonly sample: RowOutput;
}): ReactNode {
  const finished = sample.category === "Completed" || sample.category === "Removed";
  const links: Readonly<Record<Grouping, () => ReactNode>> = {
    area: () => (
      <FilterLink field="area" value={sample.area}>
        {name}
      </FilterLink>
    ),
    assignee: () => <PersonLink name={sample.assignee} />,
    iteration: () => <SprintLink path={sample.iteration}>{name}</SprintLink>,
    none: () => name,
    parent: () => (sample.parent === null ? name : <ItemLink id={sample.parent} />),
    priority: () => (
      <FilterLink field="priority" value={sample.priority}>
        {name}
      </FilterLink>
    ),
    stage: () => name,
    state: () => <FilterLink field="state" value={sample.state} finished={finished} />,
    tag: () => (sample.tags.includes(name) ? <FilterLink field="tag" value={name} /> : name),
    type: () => <FilterLink field="type" value={sample.type} />,
  };
  return links[grouping]();
}

function GroupSummary({ rows }: { readonly rows: readonly RowOutput[] }): ReactElement {
  const hours = rows.flatMap((row) => (row.remaining === null ? [] : [row.remaining]));
  const parts = workflow.map((column) => ({
    count: rows.filter((row) => columnOf(row) === column.id).length,
    key: column.id,
    label: column.title,
  }));
  return (
    <span className="ml-auto flex shrink-0 items-center gap-3 text-xs font-normal text-muted-foreground">
      {hours.length === 0 ? null : (
        <span className="tabular-nums" title="Remaining work, in hours">
          <Num value={sumPrecise(hours)} decimals={1} /> h
        </span>
      )}
      <SegmentBar parts={parts} label={`${String(rows.length)} items`} width="short" />
    </span>
  );
}

/** A group as the table shows it: its key, its heading (`null` for the one group of an ungrouped table), its note
 * and its rows. */
interface ShownGroup {
  readonly key: string;
  readonly title: ReactNode;
  readonly note: ReactNode;
  readonly rows: readonly RowOutput[];
  /** Whether the group starts folded. */
  readonly collapsed?: boolean | undefined;
}

function GroupHeader({
  group,
  open,
  toggle,
  span,
}: {
  readonly group: ShownGroup;
  readonly open: boolean;
  readonly toggle: () => void;
  readonly span: number;
}): ReactElement {
  return (
    <tr className="flex w-full items-center pt-3 pb-1">
      <th
        scope="rowgroup"
        colSpan={span}
        className="flex w-full min-w-0 items-center gap-2 px-1 text-left text-sm font-medium"
      >
        <Button
          variant="ghost"
          size="icon-xs"
          aria-expanded={open}
          aria-label={open ? "Collapse the group" : "Expand the group"}
          onClick={toggle}
        >
          {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
        </Button>
        <span className="flex min-w-0 items-center gap-2">{group.title}</span>
        <span className="text-xs font-normal text-muted-foreground tabular-nums">
          {group.rows.length}
        </span>
        {group.note === undefined || group.note === null ? null : (
          <span className="truncate text-xs font-normal text-muted-foreground">{group.note}</span>
        )}
        <GroupSummary rows={group.rows} />
      </th>
    </tr>
  );
}

export { GroupHeader, GroupName, type ShownGroup };
