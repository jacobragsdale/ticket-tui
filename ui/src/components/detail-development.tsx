/* The item's code: each pull request as a compact card, its state as an icon and a word, its title a link to it in
 * Azure DevOps when the server knows where it is, its author, its reviewers as small avatars each marked with their
 * vote, and its build; then its branches, each with a button that copies its name. */

import {
  Avatar,
  AvatarFallback,
  Badge,
  CheckIcon,
  CircleCheckIcon,
  CircleIcon,
  ClockIcon,
  CopyIcon,
  ExternalLinkIcon,
  EyeIcon,
  ShuffleIcon,
  SquarePenIcon,
  XCircleIcon,
  XIcon,
} from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { ItemDetailOutput, PullRequestRefOutput } from "#api/client.ts";
import { initials } from "#board/rows.ts";
import { branchName, buildFailed, pullRequestWord, voteOf } from "#components/detail-model.ts";
import type { VoteMark } from "#components/detail-model.ts";
import { copyText } from "#components/detail-actions.ts";
import { PersonLink } from "#components/links.tsx";

const statusIcons: Readonly<Record<string, ReactElement>> = {
  abandoned: <XCircleIcon aria-hidden className="size-3.5 shrink-0" />,
  active: <EyeIcon aria-hidden className="size-3.5 shrink-0" />,
  completed: <CircleCheckIcon aria-hidden className="size-3.5 shrink-0" />,
  draft: <SquarePenIcon aria-hidden className="size-3.5 shrink-0" />,
};

const statusLooks: Readonly<Record<string, string>> = {
  abandoned: "inline-flex items-center gap-1 text-xs text-muted-foreground",
  active: "inline-flex items-center gap-1 text-xs text-info",
  completed: "inline-flex items-center gap-1 text-xs text-success",
  draft: "inline-flex items-center gap-1 text-xs text-muted-foreground",
};

/** A vote's mark at the corner of the reviewer's avatar. */
const voteMarks: Readonly<Record<VoteMark, ReactElement | null>> = {
  approved: (
    <span className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full border border-background bg-success text-success-foreground">
      <CheckIcon aria-hidden className="size-2.5" />
    </span>
  ),
  none: null,
  rejected: (
    <span className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full border border-background bg-destructive text-destructive-foreground">
      <XIcon aria-hidden className="size-2.5" />
    </span>
  ),
  waiting: (
    <span className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full border border-background bg-warning text-warning-foreground">
      <ClockIcon aria-hidden className="size-2.5" />
    </span>
  ),
};

function Reviewer({
  name,
  vote,
  required,
}: {
  readonly name: string;
  readonly vote: number;
  readonly required: boolean;
}): ReactElement {
  const { mark, words } = voteOf(vote);
  const said = `${name}${required ? " (required)" : ""}: ${words}`;
  return (
    <li>
      <Link
        to="/people/$name"
        params={{ name }}
        title={said}
        className="relative inline-flex size-8 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="sr-only">{said}</span>
        <Avatar size="sm" aria-hidden>
          <AvatarFallback>{initials(name)}</AvatarFallback>
        </Avatar>
        {voteMarks[mark]}
      </Link>
    </li>
  );
}

function Build({ build }: { readonly build: string | null }): ReactElement | null {
  if (build === null) {
    return null;
  }
  if (buildFailed(build)) {
    return (
      <Badge variant="destructive" title={`Build ${build}`}>
        <XIcon data-icon="inline-start" />
        build {build}
      </Badge>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 text-xs text-muted-foreground"
      title={`Build ${build}`}
    >
      <CircleIcon aria-hidden className="size-3 shrink-0" />
      build {build}
    </span>
  );
}

function PullRequestCard({ pr }: { readonly pr: PullRequestRefOutput }): ReactElement {
  const word = pullRequestWord(pr.status, pr.draft);
  const title = (
    <>
      <span className="text-muted-foreground tabular-nums">!{pr.id}</span> {pr.title}
    </>
  );
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-2">
      <div className="flex min-w-0 items-start gap-2">
        <span className={statusLooks[word] ?? statusLooks["active"]}>
          {statusIcons[word] ?? statusIcons["active"]}
          {word}
        </span>
        <span className="ml-auto text-xs text-muted-foreground">{pr.repo}</span>
      </div>
      {pr.url === "" ? (
        <span className="text-sm">{title}</span>
      ) : (
        <a
          href={pr.url}
          target="_blank"
          rel="noreferrer"
          title="Open the pull request in Azure DevOps"
          className="group/pr inline-flex min-w-0 items-start gap-1 text-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0">{title}</span>
          <span className="mt-1 text-muted-foreground">
            <ExternalLinkIcon aria-hidden className="size-3" />
          </span>
        </a>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="inline-flex items-center gap-1 text-muted-foreground">
          by <PersonLink name={pr.createdBy} avatar={false} />
        </span>
        {pr.votes.length === 0 ? null : (
          <ul aria-label="Reviewers" className="flex items-center">
            {pr.votes.map((vote) => (
              <Reviewer
                key={vote.name}
                name={vote.name}
                vote={vote.vote}
                required={vote.required}
              />
            ))}
          </ul>
        )}
        <span className="ml-auto">
          <Build build={pr.build} />
        </span>
      </div>
    </li>
  );
}

function DetailDevelopment({ detail }: { readonly detail: ItemDetailOutput }): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {detail.pullRequests.length === 0 ? null : (
        <ul aria-label="Pull requests" className="flex min-w-0 flex-col gap-2">
          {detail.pullRequests.map((pr) => (
            <PullRequestCard key={pr.id} pr={pr} />
          ))}
        </ul>
      )}
      {detail.branches.length === 0 ? null : (
        <ul aria-label="Branches" className="flex min-w-0 flex-col text-xs">
          {detail.branches.map((branch) => {
            const name = branchName(branch.name);
            return (
              <li
                key={`${branch.repo}/${branch.name}`}
                className="flex min-h-7 min-w-0 items-center gap-1.5"
              >
                <span className="text-muted-foreground">
                  <ShuffleIcon aria-hidden className="size-3.5" />
                </span>
                <code className="min-w-0 truncate" title={name}>
                  {name}
                </code>
                <span className="text-muted-foreground">in {branch.repo}</span>
                <button
                  type="button"
                  aria-label={`Copy the branch name ${name}`}
                  title="Copy the branch name"
                  className="ml-auto inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => {
                    copyText(name, "Branch");
                  }}
                >
                  <CopyIcon aria-hidden className="size-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export { DetailDevelopment };
