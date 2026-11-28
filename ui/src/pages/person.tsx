/* A person's page, reached from any name: one developer on one page, for the stand-up and the 1:1. Who they are and
 * where to go from them (their items, Attention, walking their work, the people either side), their figures as tiles,
 * their work by stage as a list or a board, their entries on the Attention list with Ack and Snooze, what changed on
 * their work since the start of the working day before, and their week of hours. Every item opens in the peek panel.
 * A name the mirror does not know says so, with the way back to Team. */

import { Page, ToggleGroup, ToggleGroupItem } from "@basis/ui";
import { Navigate, getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import type {
  AttentionEntryOutput,
  HoursOutput,
  PersonOutput,
  RowOutput,
  SnapshotOutput,
} from "#api/client.ts";
import { useHours } from "#board/hours.ts";
import { usePerson } from "#board/inbox.ts";
import { useItemActions } from "#board/item-actions.ts";
import type { ItemActions } from "#board/item-actions.ts";
import { isContainer, knownPerson, personLoad, personWords } from "#board/people.ts";
import { stageOrder, stagesOf } from "#board/person-stages.ts";
import { useAttention } from "#board/queues.ts";
import type { PersonSearch } from "#board/page-search.ts";
import { useBoard } from "#board/store.ts";
import { useOwnSort, useStepKeys } from "#board/walk.ts";
import type { OwnSort } from "#board/walk.ts";
import { Conversation, NotFound } from "#components/person-conversation.tsx";
import { ItemPanel } from "#components/item-panel.tsx";
import { PersonFeed } from "#components/person-feed.tsx";
import { PersonFigures } from "#components/person-figures.tsx";
import { PersonHeader, PersonWalk } from "#components/person-header.tsx";
import { PersonWeek } from "#components/person-week.tsx";
import { PersonWork } from "#components/person-work.tsx";

const route = getRouteApi("/people/$name");

function Section({
  title,
  control,
  className,
  children,
}: {
  readonly title: string;
  readonly control?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section aria-label={title} className={className ?? "flex min-w-0 flex-col gap-2"}>
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {title}
        </h2>
        {control}
      </div>
      {children}
    </section>
  );
}

/** Everything the page reads: the person as the server answers, their hours, the Attention list, the chosen item. */
function usePersonPage(name: string): {
  readonly search: PersonSearch;
  readonly snapshot: SnapshotOutput | undefined;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly person: PersonOutput | undefined;
  readonly hours: HoursOutput | undefined;
  readonly entries: readonly AttentionEntryOutput[];
  readonly actions: ItemActions;
} {
  const search: PersonSearch = route.useSearch();
  const board = useBoard();
  const seq = board.snapshot?.seq;
  const attention = useAttention(seq);
  const chosen = search.sel === undefined ? undefined : board.byId.get(search.sel);
  const lower = name.toLowerCase();
  return {
    actions: useItemActions(board.snapshot, chosen === undefined ? [] : [chosen]),
    byId: board.byId,
    entries: (attention?.entries ?? []).filter((entry) => entry.person.toLowerCase() === lower),
    hours: useHours(name, "week", seq),
    person: usePerson(name, seq),
    search,
    snapshot: board.snapshot,
  };
}

function PersonBody({
  name,
  snapshot,
  page,
  rows,
  choose,
  open,
  tableSort,
}: {
  readonly name: string;
  readonly snapshot: SnapshotOutput;
  readonly page: ReturnType<typeof usePersonPage>;
  readonly rows: readonly RowOutput[];
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
  readonly tableSort: OwnSort;
}): ReactElement {
  const navigate = useNavigate({ from: "/people/$name" });
  const { search, person, hours, entries, actions } = page;
  const layout = search.layout ?? "list";
  const words = personWords(snapshot.me === name);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-auto">
      <PersonHeader
        name={name}
        me={snapshot.me === name}
        firstOpen={stageOrder(rows.filter((row) => row.category !== "Completed"))[0]}
        entries={entries}
        inSprint={person?.load !== null && person?.load !== undefined}
      />
      <PersonFigures
        name={name}
        words={words}
        load={personLoad(snapshot.rows, name)}
        limit={snapshot.settings.wipLimit}
        sprint={person?.load ?? null}
      />
      <Section title="Needs a conversation">
        <Conversation entries={entries} byId={page.byId} selected={search.sel} choose={choose} />
      </Section>
      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="Since yesterday">
          {person === undefined ? null : (
            <PersonFeed
              snapshot={snapshot}
              person={person}
              byId={page.byId}
              words={words}
              choose={choose}
            />
          )}
        </Section>
        {hours?.configured === true ? (
          <Section title={`${words.Heading} week`}>
            <PersonWeek hours={hours} me={snapshot.me === name} />
          </Section>
        ) : null}
      </div>
      <Section
        title={`${words.Heading} work`}
        control={
          <ToggleGroup
            aria-label="Layout"
            variant="outline"
            size="sm"
            value={[layout]}
            onValueChange={(value) => {
              navigate({
                search: (before) => ({
                  ...before,
                  layout: value[0] === "board" ? "board" : undefined,
                }),
              }).catch(reportError);
            }}
          >
            <ToggleGroupItem value="list">List</ToggleGroupItem>
            <ToggleGroupItem value="board">Board</ToggleGroupItem>
          </ToggleGroup>
        }
      >
        <PersonWork
          snapshot={snapshot}
          name={name}
          words={words}
          rows={rows}
          layout={layout}
          selected={search.sel}
          actions={actions}
          onChoose={choose}
          onOpen={open}
          tableSort={tableSort}
        />
      </Section>
    </div>
  );
}

/** Choosing an item puts it in the peek panel, replacing the history entry; opening it goes to its page; closing the
 * panel is a step of its own. */
function usePersonNavigation(): {
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
  readonly close: () => void;
} {
  const navigate = useNavigate({ from: "/people/$name" });
  return {
    choose: (id) => {
      navigate({ replace: true, search: (before) => ({ ...before, sel: id }) }).catch(reportError);
    },
    close: () => {
      navigate({ search: (before) => ({ ...before, sel: undefined }) }).catch(reportError);
    },
    open: (id) => {
      navigate({ params: { id: String(id) }, to: "/items/$id" }).catch(reportError);
    },
  };
}

/** Their work items, leaving out containers, and the order the list shows them in, by stage and then the table's
 * sort, which `j`, `k` and the panel walk. */
function theirWork(
  page: ReturnType<typeof usePersonPage>,
  tableSort: OwnSort,
): { readonly rows: readonly RowOutput[]; readonly order: readonly number[] } {
  const rows = (page.person?.items ?? []).flatMap((id) => {
    const row = page.byId.get(id);
    return row === undefined || isContainer(row) ? [] : [row];
  });
  return {
    order: stagesOf(rows).flatMap((stage) => tableSort.sorted(stage.rows).map((row) => row.id)),
    rows,
  };
}

function KnownPerson({
  name,
  snapshot,
}: {
  readonly name: string;
  readonly snapshot: SnapshotOutput;
}): ReactElement {
  const page = usePersonPage(name);
  const { choose, open, close } = usePersonNavigation();
  const tableSort = useOwnSort();
  const { search } = page;
  const { rows, order } = theirWork(page, tableSort);
  useStepKeys(order, search.sel, choose);
  return (
    <Page
      title={name}
      breadcrumb={name}
      layout="fill"
      actions={<PersonWalk roster={snapshot.roster} name={name} />}
    >
      {page.actions.dialog}
      <div className="flex min-h-0 flex-1 gap-3">
        <PersonBody
          name={name}
          snapshot={snapshot}
          page={page}
          rows={rows}
          choose={choose}
          open={open}
          tableSort={tableSort}
        />
        {search.sel === undefined ? null : (
          <ItemPanel
            id={search.sel}
            row={page.byId.get(search.sel)}
            actions={page.actions}
            order={order}
            onChoose={choose}
            onClose={close}
          />
        )}
      </div>
    </Page>
  );
}

/** The page under the name as the board spells it: an address in another case (`/people/avery%20chen`) is replaced by
 * the board's, since every match after this one is exact. */
function PersonPage(): ReactElement {
  const { name } = route.useParams();
  const { snapshot } = useBoard();
  if (snapshot === undefined) {
    return <Page title={name}>{null}</Page>;
  }
  const known = knownPerson([...snapshot.roster, ...snapshot.people], name);
  if (known === undefined) {
    return <NotFound name={name} />;
  }
  if (known !== name) {
    return <Navigate to="/people/$name" params={{ name: known }} search replace />;
  }
  return <KnownPerson name={name} snapshot={snapshot} />;
}

export { PersonPage };
