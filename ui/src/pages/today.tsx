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
  DateTime,
  Page,
} from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import type { NeedsMeOutput, RowOutput, SnapshotOutput, TodayOutput } from "#api/client.ts";
import { useItemActions } from "#board/item-actions.ts";
import { useMark, useToday, workday } from "#board/queues.ts";
import { byRecency } from "#board/rows.ts";
import { useBoard } from "#board/store.ts";
import { Detail } from "#components/detail.tsx";
import { DigestButton } from "#components/digest-dialog.tsx";
import { RowLines } from "#components/row-list.tsx";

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

/** Working days from today to `finish`, today counted. */
function workingDaysUntil(finish: string): number {
  const end = Date.parse(finish);
  let left = 0;
  for (const day = new Date(); day.getTime() <= end; day.setDate(day.getDate() + 1)) {
    left += workday(day) ? 1 : 0;
  }
  return left;
}

function sprintLine(snapshot: SnapshotOutput): string {
  const current = snapshot.iterations.find((iteration) => iteration.bucket === "current");
  if (current?.finish === null || current === undefined) {
    return "no sprint scheduled";
  }
  return `${current.name}, ${String(workingDaysUntil(current.finish))} working days left`;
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
    <Card className="min-w-0 flex-1">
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
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                choose(entry.id);
              }}
            >
              {entry.id}
            </Button>
            <span className="min-w-0 flex-1">
              {byId.get(entry.id)?.title ?? ""}
              <span className="block text-xs text-muted-foreground">
                {entry.assignedBy === null ? "assigned" : `assigned by ${entry.assignedBy}`} ·{" "}
                <DateTime value={entry.assignedAt} />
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
                    since <DateTime value={entry.since} />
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

function TodayPage(): ReactElement {
  const search = route.useSearch();
  const board = useBoard();
  const navigate = useNavigate({ from: "/today" });
  const today = useToday(board.snapshot?.seq);
  const chosen = search.sel === undefined ? undefined : board.byId.get(search.sel);
  const actions = useItemActions(board.snapshot, chosen === undefined ? [] : [chosen]);
  const choose = (id: number): void => {
    navigate({ replace: true, search: { sel: id } }).catch(reportError);
  };
  const open = (id: number): void => {
    navigate({ params: { id: String(id) }, to: "/items/$id" }).catch(reportError);
  };
  const { snapshot } = board;
  return (
    <Page
      title="Today"
      description={snapshot === undefined ? undefined : sprintLine(snapshot)}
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
          {snapshot === undefined
            ? null
            : sectionsOf(snapshot).map((section) => (
                <section
                  key={section.title}
                  aria-label={section.title}
                  className="flex flex-col gap-1"
                >
                  <h2 className="text-sm font-medium">
                    {section.title}{" "}
                    <span className="text-muted-foreground tabular-nums">
                      ({section.rows.length})
                    </span>
                    {section.note === undefined ? null : (
                      <span className="pl-2 text-xs text-muted-foreground">{section.note}</span>
                    )}
                  </h2>
                  <RowLines rows={section.rows} selected={search.sel} choose={choose} open={open} />
                </section>
              ))}
        </div>
        {search.sel === undefined ? null : (
          <aside
            aria-label="Item"
            className="w-96 shrink-0 overflow-auto border-l border-border pl-3"
          >
            <Detail
              id={search.sel}
              row={chosen}
              onEditField={actions.handleEditField}
              onComment={(text) => {
                if (search.sel !== undefined) {
                  actions.comment(search.sel, text);
                }
              }}
              onSaveText={(field, text) => {
                if (search.sel !== undefined) {
                  actions.edit([search.sel], field, text);
                }
              }}
            />
          </aside>
        )}
      </div>
    </Page>
  );
}

export { TodayPage };
