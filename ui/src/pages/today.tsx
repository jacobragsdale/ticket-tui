/* Today: my own work, in the order I should look at it. New to me, everything assigned to me since I last marked it
 * seen, with who assigned it, is the landing zone; Needs me is the code side, the reviews I owe and my pull requests
 * that need me. Then my open work: blocked, in progress (the longest-running first), this sprint not started, the
 * leftovers in past sprints, and the work in no sprint, which is where assigned-and-forgotten lives. Seen, or any
 * edit, takes an item out of New to me. */

import {
  Badge,
  Button,
  ButtonLink,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Page,
} from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import type {
  NeedsMeOutput,
  RowOutput,
  SnapshotOutput,
  SprintOutput,
  TodayOutput,
} from "#api/client.ts";
import { ownColumns } from "#board/columns.ts";
import { useItemActions } from "#board/item-actions.ts";
import { useMark, useToday } from "#board/queues.ts";
import { useSprint } from "#board/sprint.ts";
import { byRecency } from "#board/rows.ts";
import { useBoard } from "#board/store.ts";
import { DigestButton } from "#components/digest-dialog.tsx";
import { ItemPanel } from "#components/item-panel.tsx";
import { ItemLink, PersonLink, RelativeTime } from "#components/links.tsx";
import { RowTable } from "#components/row-table.tsx";

const route = getRouteApi("/today");

const needsWords: Readonly<Record<NeedsMeOutput["kind"], string>> = {
  changes: "changes asked on yours",
  failing: "your build failed",
  review: "wants your review",
};

function started(row: RowOutput): boolean {
  return row.category === "InProgress" || row.category === "Resolved";
}

interface Section {
  readonly title: string;
  readonly rows: readonly RowOutput[];
  readonly note?: string;
}

/** My open work, in the sections Today lists it under, each in its reading order. */
function sectionsOf(snapshot: SnapshotOutput): readonly Section[] {
  const { me } = snapshot;
  const buckets = new Map(
    snapshot.iterations.map((iteration) => [iteration.path, iteration.bucket]),
  );
  const mine = snapshot.rows.filter(
    (row) =>
      me !== null &&
      row.assignee === me &&
      row.category !== "Completed" &&
      row.category !== "Removed",
  );
  const bucket = (row: RowOutput): string => buckets.get(row.iteration) ?? "backlog";
  const blocked = mine.filter((row) => row.blocked);
  const rest = mine.filter((row) => !row.blocked);
  return [
    { rows: blocked, title: "Blocked" },
    {
      rows: rest
        .filter((row) => started(row))
        .toSorted((left, right) => (right.age ?? 0) - (left.age ?? 0)),
      title: "In progress",
    },
    {
      rows: byRecency(rest.filter((row) => !started(row) && bucket(row) === "current")),
      title: "This sprint, not started",
    },
    {
      rows: byRecency(rest.filter((row) => !started(row) && bucket(row) === "past")),
      title: "Leftovers from past sprints",
    },
    {
      note: "where forgotten work hides",
      rows: byRecency(rest.filter((row) => !started(row) && bucket(row) === "backlog")),
      title: "No sprint",
    },
    {
      rows: byRecency(rest.filter((row) => !started(row) && bucket(row) === "future")),
      title: "Later sprints",
    },
  ].filter((section) => section.rows.length > 0);
}

/** The sprint line under the title, from the server's own count, the one Sprint shows: today and the finish day
 * included. */
function sprintText(sprint: SprintOutput | undefined): string {
  if (sprint === undefined) {
    return "";
  }
  return sprint.bucket === "current"
    ? `${sprint.name}, ${String(sprint.daysLeft)} working days left`
    : "no sprint scheduled";
}

function SprintLine({ seq }: { readonly seq: number | undefined }): ReactElement {
  return <>{sprintText(useSprint(undefined, seq))}</>;
}

function QueueCard({
  title,
  count,
  children,
}: {
  readonly title: string;
  readonly count: number;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Card className="min-w-0 flex-1 basis-72">
      <CardHeader>
        <CardTitle>
          {title} <span className="text-muted-foreground tabular-nums">({count})</span>
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function NewToMe({
  today,
  byId,
  choose,
}: {
  readonly today: TodayOutput | undefined;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly choose: (id: number) => void;
}): ReactElement {
  const mark = useMark();
  const entries = today?.newToMe ?? [];
  return (
    <QueueCard title="New to me" count={entries.length}>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing new assigned to you.</p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {entries.map((entry) => (
          <li key={entry.id} className="flex items-start gap-2 text-sm">
            <span className="w-14 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">
              {entry.id}
            </span>
            <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
              <ItemLink id={entry.id} onChoose={choose}>
                {byId.get(entry.id)?.title ?? ""}
              </ItemLink>
              <span className="block text-xs text-muted-foreground">
                {entry.assignedBy === null ? (
                  "assigned"
                ) : (
                  <>
                    assigned by <PersonLink name={entry.assignedBy} avatar={false} />
                  </>
                )}{" "}
                · <RelativeTime value={entry.assignedAt} />
              </span>
            </span>
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                mark({ kind: "seen", subject: String(entry.id) });
              }}
            >
              Seen
            </Button>
          </li>
        ))}
      </ul>
    </QueueCard>
  );
}

function NeedsMe({ today }: { readonly today: TodayOutput | undefined }): ReactElement {
  const entries = today?.needsMe ?? [];
  return (
    <QueueCard title="Needs me" count={entries.length}>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No pull request is waiting on you.</p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {entries.map((entry) => (
          <li key={entry.pullRequest} className="flex items-start gap-2 text-sm">
            <ButtonLink href={entry.url} target="_blank" rel="noreferrer" variant="link" size="xs">
              !{entry.pullRequest}
            </ButtonLink>
            <span className="min-w-0 flex-1">
              {entry.title}
              <span className="block text-xs text-muted-foreground">
                <Badge variant={entry.kind === "review" ? "info" : "destructive"}>
                  {needsWords[entry.kind]}
                </Badge>
                {entry.since === null ? null : (
                  <>
                    {" "}
                    since <RelativeTime value={entry.since} />
                  </>
                )}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </QueueCard>
  );
}

/** Choosing an item puts it in the panel; opening it goes to its page. */
function useTodayNavigation(): {
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
} {
  const navigate = useNavigate({ from: "/today" });
  return {
    choose: (id) => {
      navigate({ replace: true, search: { sel: id } }).catch(reportError);
    },
    open: (id) => {
      navigate({ params: { id: String(id) }, to: "/items/$id" }).catch(reportError);
    },
  };
}

function TodayPage(): ReactElement {
  const search = route.useSearch();
  const board = useBoard();
  const navigate = useNavigate({ from: "/today" });
  const today = useToday(board.snapshot?.seq);
  const chosen = search.sel === undefined ? undefined : board.byId.get(search.sel);
  const actions = useItemActions(board.snapshot, chosen === undefined ? [] : [chosen]);
  const { choose, open } = useTodayNavigation();
  const { snapshot } = board;
  const sections = snapshot === undefined ? [] : sectionsOf(snapshot);
  return (
    <Page
      title="Today"
      description={<SprintLine seq={snapshot?.seq} />}
      layout="fill"
      actions={<DigestButton />}
    >
      {actions.dialog}
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-auto">
          <div className="flex flex-wrap gap-3">
            <NewToMe today={today} byId={board.byId} choose={choose} />
            <NeedsMe today={today} />
          </div>
          {snapshot === undefined ? null : (
            <RowTable
              label="My open work"
              columns={ownColumns}
              groups={sections.map((section) => ({
                key: section.title,
                note: section.note,
                rows: section.rows,
                title: section.title,
              }))}
              selected={search.sel}
              onChoose={choose}
              onOpen={open}
              empty="Nothing open is assigned to you."
            />
          )}
        </div>
        {search.sel === undefined ? null : (
          <ItemPanel
            id={search.sel}
            row={chosen}
            actions={actions}
            order={sections.flatMap((section) => section.rows.map((row) => row.id))}
            onChoose={choose}
            onClose={() => {
              navigate({ search: {} }).catch(reportError);
            }}
          />
        )}
      </div>
    </Page>
  );
}

export { TodayPage };
