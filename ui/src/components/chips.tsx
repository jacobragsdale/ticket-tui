/* The small parts a card, a table row and the details share: a work item's state, priority, code and type. Colour is
 * kept for signals: a state is a small dot in its category's colour and its name in plain text, a priority is quiet
 * text unless it is P1 or P2, and only a failing pull request is a pill. Each says what it means in words as well as
 * by colour. */

import {
  Badge,
  CheckIcon,
  CircleCheckIcon,
  CircleExclamationPointIcon,
  CircleIcon,
  EyeIcon,
  InfoIcon,
  LandmarkIcon,
  ShuffleIcon,
  SparklesIcon,
  SquarePenIcon,
  UserIcon,
  XIcon,
} from "@basis/ui";
import type { ReactElement } from "react";

import type { RowOutput } from "#api/client.ts";

const dotLooks: Readonly<Record<RowOutput["category"], string>> = {
  Completed: "size-2 shrink-0 rounded-full bg-success",
  InProgress: "size-2 shrink-0 rounded-full bg-info",
  Proposed: "size-2 shrink-0 rounded-full border border-muted-foreground",
  Removed: "size-2 shrink-0 rounded-full bg-muted-foreground",
  Resolved: "size-2 shrink-0 rounded-full bg-primary",
  Unknown: "size-2 shrink-0 rounded-full border border-muted-foreground",
};

const categoryWords: Readonly<Record<RowOutput["category"], string>> = {
  Completed: "done",
  InProgress: "in progress",
  Proposed: "to do",
  Removed: "removed",
  Resolved: "resolved",
  Unknown: "to do",
};

/** A state's dot alone, in its category's colour, its name in its title and for a screen reader. */
function StateDot({
  state,
  category,
}: {
  readonly state: string;
  readonly category: RowOutput["category"];
}): ReactElement {
  return (
    <>
      <span className={dotLooks[category]} title={state} />
      <span className="sr-only">{state}</span>
    </>
  );
}

/** A state: a dot in its category's colour, then its name. */
function StateChip({
  state,
  category,
}: {
  readonly state: string;
  readonly category: RowOutput["category"];
}): ReactElement {
  return (
    <span
      className="inline-flex min-w-0 items-center gap-1.5"
      title={`${state}, ${categoryWords[category]}`}
    >
      <span className={dotLooks[category]} />
      <span className="truncate">{state}</span>
    </span>
  );
}

const priorityLooks: Readonly<Record<number, string>> = {
  1: "font-medium text-destructive tabular-nums",
  2: "text-warning tabular-nums",
};

/** A priority as `P1` … `P4`: P1 in the destructive tone, P2 in the warning tone, the rest muted. Nothing for none. */
function PriorityChip({ priority }: { readonly priority: number | null }): ReactElement | null {
  if (priority === null) {
    return null;
  }
  return (
    <span
      className={priorityLooks[priority] ?? "text-muted-foreground tabular-nums"}
      title={`Priority ${String(priority)}`}
    >
      P{priority}
    </span>
  );
}

const codeWords: Readonly<Record<Exclude<RowOutput["code"], "none">, readonly [string, string]>> = {
  approved: ["approved", "Pull request approved"],
  branch: ["branch", "A branch, no pull request yet"],
  draft: ["draft", "Draft pull request"],
  failing: ["failing", "Pull request build failing"],
  merged: ["merged", "Pull request merged"],
  open: ["in review", "Pull request open for review"],
};

const codeIcons: Readonly<Record<Exclude<RowOutput["code"], "none" | "failing">, ReactElement>> = {
  approved: <CheckIcon className="size-3.5 shrink-0" />,
  branch: <ShuffleIcon className="size-3.5 shrink-0" />,
  draft: <SquarePenIcon className="size-3.5 shrink-0" />,
  merged: <CircleCheckIcon className="size-3.5 shrink-0" />,
  open: <EyeIcon className="size-3.5 shrink-0" />,
};

/** How far a work item's code has got: an icon and a word, a destructive pill when its build fails, nothing without
 * code. */
function CodeChip({ code }: { readonly code: RowOutput["code"] }): ReactElement | null {
  if (code === "none") {
    return null;
  }
  const [word, title] = codeWords[code];
  if (code === "failing") {
    return (
      <Badge variant="destructive" title={title}>
        <XIcon data-icon="inline-start" />
        {word}
      </Badge>
    );
  }
  return (
    <span
      className={
        code === "approved"
          ? "inline-flex items-center gap-1 whitespace-nowrap text-success"
          : "inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground"
      }
      title={title}
    >
      {codeIcons[code]}
      {word}
    </span>
  );
}

/** Each work item type's icon; a type not listed takes a plain circle. */
const typeIcons: ReadonlyMap<string, ReactElement> = new Map([
  ["Bug", <CircleExclamationPointIcon key="bug" className="size-3.5 shrink-0" />],
  ["Epic", <LandmarkIcon key="epic" className="size-3.5 shrink-0" />],
  ["Feature", <SparklesIcon key="feature" className="size-3.5 shrink-0" />],
  ["Issue", <InfoIcon key="issue" className="size-3.5 shrink-0" />],
  ["Product Backlog Item", <UserIcon key="pbi" className="size-3.5 shrink-0" />],
  ["Task", <CircleCheckIcon key="task" className="size-3.5 shrink-0" />],
  ["User Story", <UserIcon key="story" className="size-3.5 shrink-0" />],
]);

const otherType = <CircleIcon className="size-3.5 shrink-0" />;

/** A work item's type as a small icon, named for a screen reader and in its title; with `label`, its name beside it. */
function TypeIcon({
  type,
  label = false,
}: {
  readonly type: string;
  readonly label?: boolean;
}): ReactElement {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-muted-foreground" title={type}>
      {typeIcons.get(type) ?? otherType}
      <span className={label ? "truncate" : "sr-only"}>{type}</span>
    </span>
  );
}

export { CodeChip, PriorityChip, StateChip, StateDot, TypeIcon };
