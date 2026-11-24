/* One work item's details, as the panel beside a list and the item's own page show them: its fields, its
 * description and acceptance criteria as the text ticket-tui renders them, its family, its pull requests and branches,
 * its comments and its history. Comments and history are read from Azure DevOps when they are behind the item, as
 * the TUI reads them, and the panel asks again until they land. */

import {
  Badge,
  ButtonLink,
  DateTime,
  DescriptionList,
  ErrorAlert,
  ExternalLinkIcon,
  Skeleton,
  Spinner,
} from "@basis/ui";
import type { ReactElement, ReactNode } from "react";

import { getGetItemQueryKey, useGetItem } from "#api/client.ts";
import type { ItemDetailOutput, RowOutput } from "#api/client.ts";
import { leaf } from "#board/rows.ts";
import { CodeChip, PriorityBadge, StateBadge } from "#components/chips.tsx";

function Heading({ children }: { readonly children: ReactNode }): ReactElement {
  return <h3 className="pt-2 text-xs font-medium text-muted-foreground uppercase">{children}</h3>;
}

function Text({ text, empty }: { readonly text: string; readonly empty: string }): ReactElement {
  return text.trim() === "" ? (
    <p className="text-sm text-muted-foreground">{empty}</p>
  ) : (
    <p className="text-sm whitespace-pre-wrap">{text}</p>
  );
}

const voteWords: Readonly<Record<number, string>> = {
  [-10]: "rejected",
  [-5]: "waiting for the author",
  0: "no vote",
  5: "approved with suggestions",
  10: "approved",
};

function Development({ detail }: { readonly detail: ItemDetailOutput }): ReactElement | null {
  if (detail.pullRequests.length === 0 && detail.branches.length === 0) {
    return null;
  }
  return (
    <>
      <Heading>Development</Heading>
      <ul className="flex flex-col gap-2 text-sm">
        {detail.pullRequests.map((pr) => (
          <li key={pr.id} className="flex flex-col gap-1">
            <span>
              !{pr.id} {pr.title} <Badge variant="outline">{pr.draft ? "draft" : pr.status}</Badge>
              {pr.build === null ? null : (
                <Badge variant={pr.build === "rejected" ? "destructive" : "outline"}>
                  build {pr.build}
                </Badge>
              )}
            </span>
            <span className="text-xs text-muted-foreground">
              {pr.repo} · by {pr.createdBy}
              {pr.votes
                .map((vote) => ` · ${vote.name} ${voteWords[vote.vote] ?? String(vote.vote)}`)
                .join("")}
            </span>
          </li>
        ))}
        {detail.branches.map((branch) => (
          <li key={`${branch.repo}/${branch.name}`} className="text-xs text-muted-foreground">
            branch {branch.name.replace("refs/heads/", "")} in {branch.repo}
          </li>
        ))}
      </ul>
    </>
  );
}

function Family({ detail }: { readonly detail: ItemDetailOutput }): ReactElement | null {
  if (detail.ancestors.length === 0 && detail.children.length === 0) {
    return null;
  }
  return (
    <>
      <Heading>Family</Heading>
      <ul className="flex flex-col gap-1 text-sm">
        {detail.ancestors.map((item) => (
          <li key={item.id} className="text-muted-foreground">
            ↑ {item.id} {item.title} · {item.state}
          </li>
        ))}
        {detail.children.map((item) => (
          <li key={item.id}>
            ↓ {item.id} {item.title} · {item.state}
          </li>
        ))}
      </ul>
    </>
  );
}

function Discussion({ detail }: { readonly detail: ItemDetailOutput }): ReactElement {
  return (
    <>
      <Heading>
        Comments{" "}
        {detail.detailsLoading ? <Spinner aria-label="Reading comments and history" /> : null}
      </Heading>
      {detail.comments.length === 0 ? (
        <p className="text-sm text-muted-foreground">No comments</p>
      ) : null}
      <ul className="flex flex-col gap-3">
        {detail.comments.map((comment) => (
          <li key={comment.id} className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">
              {comment.author ?? "Someone"} · <DateTime value={comment.createdAt} />
            </span>
            <p className="text-sm whitespace-pre-wrap">{comment.text}</p>
          </li>
        ))}
      </ul>
      <Heading>History</Heading>
      <ul className="flex flex-col gap-1 text-xs">
        {detail.history.map((change) => (
          <li key={`${String(change.revision)}-${change.field}`}>
            <DateTime value={change.changedAt} /> · {change.changedBy ?? "Someone"} · {change.field}
            : {change.oldValue ?? "—"} → {change.newValue ?? "—"}
          </li>
        ))}
      </ul>
    </>
  );
}

function Fields({ row }: { readonly row: RowOutput }): ReactElement {
  return (
    <DescriptionList
      items={[
        { description: <StateBadge row={row} />, term: "State" },
        { description: row.assignee ?? "Unassigned", term: "Assignee" },
        {
          description: row.priority === null ? "None" : <PriorityBadge priority={row.priority} />,
          term: "Priority",
        },
        { description: leaf(row.iteration), term: "Sprint" },
        { description: leaf(row.area), term: "Area" },
        { description: row.tags.length === 0 ? "None" : row.tags.join(", "), term: "Tags" },
        { description: row.code === "none" ? "None" : <CodeChip code={row.code} />, term: "Code" },
        { description: <DateTime value={row.changedAt} />, term: "Changed" },
      ]}
    />
  );
}

/** How often the panel asks again while comments and history are being read, in milliseconds. */
const detailsPollEvery = 1000;

/** One work item's details, kept current with its row. */
function Detail({
  id,
  row,
}: {
  readonly id: number;
  readonly row: RowOutput | undefined;
}): ReactElement {
  const item = useGetItem(id, {
    query: {
      queryKey: [...getGetItemQueryKey(id), row?.rev, row?.detailsRev],
      refetchInterval: (query) =>
        query.state.data?.data.detailsLoading === true ? detailsPollEvery : false,
    },
  });
  const detail = item.data?.data;
  if (detail === undefined) {
    return item.error === null ? (
      <Skeleton className="h-40 w-full" />
    ) : (
      <ErrorAlert error={item.error} />
    );
  }
  return (
    <article
      className="flex min-w-0 flex-col gap-2"
      aria-label={`${String(detail.row.id)} ${detail.row.title}`}
    >
      <div className="flex items-start gap-2">
        <h2 className="flex-1 text-base font-semibold">
          <span className="text-muted-foreground tabular-nums">{detail.row.id}</span>{" "}
          {detail.row.title}
        </h2>
        <ButtonLink
          href={detail.row.url}
          target="_blank"
          rel="noreferrer"
          variant="ghost"
          size="icon-sm"
          aria-label="Open in Azure DevOps"
        >
          <ExternalLinkIcon />
        </ButtonLink>
      </div>
      <Fields row={detail.row} />
      <Family detail={detail} />
      <Development detail={detail} />
      <Heading>Description</Heading>
      <Text text={detail.description} empty="No description" />
      <Heading>Acceptance criteria</Heading>
      <Text text={detail.acceptanceCriteria} empty="No acceptance criteria" />
      <Discussion detail={detail} />
    </article>
  );
}

export { Detail };
