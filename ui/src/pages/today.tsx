/* Today: my own work, as a daily briefing read top to bottom. A row of figures first, each opening the list behind
 * it: work in progress against the soft limit, blocked, new to me, needs me, today's hours and my share of the
 * sprint. Then the two queues: New to me, everything assigned to me since I last marked it seen, with who assigned
 * it, and Needs me, the pull requests waiting on me; and beside them this week's hours and finished work. Then my
 * open work in one table, in the plan's order: blocked, in progress (the longest-running first), this sprint not
 * started, other active, no sprint (where assigned-and-forgotten lives), the backlog of later sprints and the epics
 * and features I own, those two folded. Each section's name opens the same rows in Items. Seen, or any edit, takes an
 * item out of New to me. */

import { Page, defaultZone } from "@basis/ui";
import { Link, getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { SnapshotOutput } from "#api/client.ts";
import { ownColumns } from "#board/columns.ts";
import { useCurrentSprint } from "#board/current-sprint.ts";
import { itemsSearch } from "#board/filters.ts";
import { useHours } from "#board/hours.ts";
import { useItemActions } from "#board/item-actions.ts";
import { useToday } from "#board/queues.ts";
import { useOwnSort, useStepKeys } from "#board/walk.ts";
import type { OwnSort } from "#board/walk.ts";
import { useBoard } from "#board/store.ts";
import { sectionsOf } from "#board/today-sections.ts";
import type { Section } from "#board/today-sections.ts";
import { DigestButton } from "#components/digest-dialog.tsx";
import { ItemPanel } from "#components/item-panel.tsx";
import { RowTable } from "#components/row-table.tsx";
import type { RowGroup } from "#components/row-table.tsx";
import { NeedsMe } from "#components/today-needs.tsx";
import { NewToMe } from "#components/today-queues.tsx";
import { TodayTiles } from "#components/today-tiles.tsx";
import { TodayWeek } from "#components/today-week.tsx";

const route = getRouteApi("/today");

const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;
const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** A day in words, as the page's heading names it: `Friday 27 November`. */
function dayInWords(day: Temporal.PlainDate): string {
  return `${weekdays[day.dayOfWeek - 1] ?? ""} ${String(day.day)} ${months[day.month - 1] ?? ""}`;
}

/** A section as the table's group, its rows in the table's sort: its name a link to the same rows in Items. */
function groupOf(section: Section, sorted: OwnSort["sorted"]): RowGroup {
  return {
    collapsed: section.collapsed,
    key: section.key,
    name: section.title,
    note: section.note,
    rows: sorted(section.rows),
    title: (
      <Link
        to="/items"
        search={itemsSearch(section.query)}
        title={`Open these ${String(section.rows.length)} in Items`}
        className="inline-flex min-h-6 items-center underline-offset-2 hover:underline"
      >
        {section.title}
      </Link>
    ),
  };
}

interface Navigation {
  /** Puts an item in the panel. */
  readonly handleChoose: (id: number) => void;
  /** Goes to an item's page. */
  readonly handleOpen: (id: number) => void;
  /** Closes the panel. */
  readonly handleClose: () => void;
}

function useTodayNavigation(): Navigation {
  const navigate = useNavigate({ from: "/today" });
  return {
    handleChoose: (id) => {
      navigate({ replace: true, search: { sel: id } }).catch(reportError);
    },
    handleClose: () => {
      navigate({ search: {} }).catch(reportError);
    },
    handleOpen: (id) => {
      navigate({ params: { id: String(id) }, to: "/items/$id" }).catch(reportError);
    },
  };
}

function MyWork({
  snapshot,
  sections,
  selected,
  navigation,
  tableSort,
}: {
  readonly snapshot: SnapshotOutput | undefined;
  readonly sections: readonly Section[];
  readonly selected: number | undefined;
  readonly navigation: Navigation;
  readonly tableSort: OwnSort;
}): ReactElement | null {
  if (snapshot === undefined) {
    return null;
  }
  return (
    <section aria-labelledby="my-work" className="flex min-w-0 flex-col gap-1">
      <h2
        id="my-work"
        className="text-xs font-medium tracking-wide text-muted-foreground uppercase"
      >
        My work
      </h2>
      <RowTable
        label="My open work"
        columns={ownColumns}
        groups={sections.map((section) => groupOf(section, tableSort.sorted))}
        sort={tableSort.sort}
        onSortChange={tableSort.handleSortChange}
        selected={selected}
        onChoose={navigation.handleChoose}
        onOpen={navigation.handleOpen}
        empty="Nothing open is assigned to you."
      />
    </section>
  );
}

/** The page's data: the board, Today's queues, my week's hours, the current sprint, my sections and their order. */
function useTodayData(sel: number | undefined, tableSort: OwnSort) {
  const board = useBoard();
  const { snapshot } = board;
  const sections = snapshot === undefined ? [] : sectionsOf(snapshot);
  const chosen = sel === undefined ? undefined : board.byId.get(sel);
  return {
    actions: useItemActions(snapshot, chosen === undefined ? [] : [chosen]),
    board,
    chosen,
    hours: useHours("me", "week", snapshot?.seq),
    order: sections
      .filter((section) => section.collapsed !== true)
      .flatMap((section) => tableSort.sorted(section.rows).map((row) => row.id)),
    sections,
    sprint: useCurrentSprint(),
    today: useToday(snapshot?.seq),
  };
}

function TodayPage(): ReactElement {
  const { sel } = route.useSearch();
  const tableSort = useOwnSort();
  const { actions, board, chosen, hours, order, sections, sprint, today } = useTodayData(
    sel,
    tableSort,
  );
  const { snapshot } = board;
  const navigation = useTodayNavigation();
  useStepKeys(order, sel, navigation.handleChoose);
  return (
    <Page
      title="Today"
      description={dayInWords(Temporal.Now.plainDateISO(defaultZone))}
      layout="fill"
      actions={<DigestButton />}
    >
      {actions.dialog}
      <div className="flex min-h-0 flex-1 gap-3">
        <div
          data-today-column
          className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-auto pb-4"
        >
          {snapshot === undefined ? null : (
            <TodayTiles snapshot={snapshot} today={today} hours={hours} sprint={sprint} />
          )}
          <div className="grid grid-cols-1 items-start gap-3 @4xl:grid-cols-3">
            <div className="grid grid-cols-1 content-start gap-3 @2xl:grid-cols-2 @4xl:col-span-2">
              <NewToMe today={today} byId={board.byId} onChoose={navigation.handleChoose} />
              <NeedsMe today={today} onChoose={navigation.handleChoose} />
            </div>
            {snapshot === undefined ? null : <TodayWeek snapshot={snapshot} hours={hours} />}
          </div>
          <MyWork
            snapshot={snapshot}
            sections={sections}
            selected={sel}
            navigation={navigation}
            tableSort={tableSort}
          />
        </div>
        {sel === undefined ? null : (
          <ItemPanel
            id={sel}
            row={chosen}
            actions={actions}
            order={order}
            onChoose={navigation.handleChoose}
            onClose={navigation.handleClose}
          />
        )}
      </div>
    </Page>
  );
}

export { TodayPage };
