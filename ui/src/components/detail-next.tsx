/* Where to go from the item: Azure DevOps, its link copied, copy branch and start, more by its assignee, more in its
 * sprint, and its siblings. Each is a link or a button in one quiet list. */

import { ArrowRightIcon, CopyIcon, ExternalLinkIcon, ShuffleIcon, cn } from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import type { RowOutput } from "#api/client.ts";
import { filterQuery, itemsSearch } from "#board/filters.ts";
import { leaf } from "#board/rows.ts";
import { copyText } from "#components/detail-actions.ts";
import type { GoTarget } from "#components/detail-actions.ts";

const stepLook =
  "inline-flex min-h-7 w-full items-center gap-2 rounded-sm px-1 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring";

function Step({
  target,
  icon,
  children,
}: {
  readonly target: GoTarget;
  readonly icon?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <li>
      <Link {...target} className={stepLook}>
        {icon ?? (
          <span className="text-muted-foreground">
            <ArrowRightIcon aria-hidden className="size-3.5" />
          </span>
        )}
        <span className="min-w-0 truncate">{children}</span>
      </Link>
    </li>
  );
}

function DetailNext({
  row,
  onStart,
}: {
  readonly row: RowOutput;
  /** Assigns the item to me, moves it to in progress and copies its branch name, as `B` does. */
  readonly onStart: (() => void) | undefined;
}): ReactElement {
  return (
    <ul aria-label="Next steps" className="flex min-w-0 flex-col">
      <li>
        <a
          href={row.url}
          target="_blank"
          rel="noreferrer"
          className={stepLook}
          title="Open in Azure DevOps (o)"
        >
          <span className="text-muted-foreground">
            <ExternalLinkIcon aria-hidden className="size-3.5" />
          </span>
          Open in Azure DevOps
        </a>
      </li>
      <li>
        <button
          type="button"
          className={cn(stepLook, "cursor-pointer")}
          onClick={() => {
            copyText(row.url, "Link");
          }}
        >
          <span className="text-muted-foreground">
            <CopyIcon aria-hidden className="size-3.5" />
          </span>
          Copy link
        </button>
      </li>
      {onStart === undefined ? null : (
        <li>
          <button
            type="button"
            className={cn(stepLook, "cursor-pointer")}
            title="Copy branch and start (B)"
            onClick={onStart}
          >
            <span className="text-muted-foreground">
              <ShuffleIcon aria-hidden className="size-3.5" />
            </span>
            Copy branch and start
          </button>
        </li>
      )}
      <Step target={{ search: itemsSearch(filterQuery("assignee", row.assignee)), to: "/items" }}>
        {row.assignee === null ? "More unassigned work" : `More by ${row.assignee}`}
      </Step>
      <Step target={{ search: itemsSearch(filterQuery("iteration", row.iteration)), to: "/items" }}>
        More in {leaf(row.iteration)}
      </Step>
      {row.parent === null ? null : (
        <Step
          target={{ search: itemsSearch(filterQuery("parent", row.parent), true), to: "/items" }}
        >
          Siblings
        </Step>
      )}
    </ul>
  );
}

export { DetailNext };
