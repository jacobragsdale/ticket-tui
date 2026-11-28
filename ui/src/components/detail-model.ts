/* What the details make of an item's answer before drawing it, kept apart from the drawing so it can be tested: the
 * comments and the field changes merged into one timeline, a revision's changes grouped into one entry, the states it
 * has been through as the parts of a bar, its siblings in order, a reviewer's vote in words, and the long fields read
 * into paragraphs and lists. Nothing here formats a number for display. */

import type {
  ChangeOutput,
  CommentOutput,
  RowOutput,
  SnapshotOutput,
  TransitionOutput,
} from "#api/client.ts";

type Category = RowOutput["category"];

/** The changes one person made in one revision, which the timeline shows as one entry. */
interface ChangeGroup {
  readonly revision: number;
  readonly at: string;
  readonly by: string | null;
  readonly changes: readonly ChangeOutput[];
}

type TimelineEntry =
  | {
      readonly kind: "comment";
      readonly key: string;
      readonly at: string;
      readonly comment: CommentOutput;
    }
  | {
      readonly kind: "changes";
      readonly key: string;
      readonly at: string;
      readonly group: ChangeGroup;
    };

type TimelineOrder = "newest" | "oldest";
type TimelineFilter = "all" | "comments" | "changes";

/** A revision's changes as one group, a run of consecutive changes in one revision by one person, in the order the
 * history lists them. */
function groupChanges(history: readonly ChangeOutput[]): readonly ChangeGroup[] {
  const groups: ChangeGroup[] = [];
  for (const change of history) {
    const last = groups.at(-1);
    if (last?.revision === change.revision && last.by === change.changedBy) {
      groups[groups.length - 1] = { ...last, changes: [...last.changes, change] };
    } else {
      groups.push({
        at: change.changedAt,
        by: change.changedBy,
        changes: [change],
        revision: change.revision,
      });
    }
  }
  return groups;
}

function instantOf(value: string): Temporal.Instant {
  return Temporal.Instant.from(value);
}

/** Comments and grouped changes in one list, by time, newest or oldest first, narrowed to one kind when asked. Two
 * entries at one instant keep a fixed order: the change before the comment, oldest first. */
function timeline(
  comments: readonly CommentOutput[],
  history: readonly ChangeOutput[],
  order: TimelineOrder = "newest",
  filter: TimelineFilter = "all",
): readonly TimelineEntry[] {
  const said: readonly TimelineEntry[] =
    filter === "changes"
      ? []
      : comments.map((comment) => ({
          at: comment.createdAt,
          comment,
          key: `c${String(comment.id)}`,
          kind: "comment",
        }));
  const done: readonly TimelineEntry[] =
    filter === "comments"
      ? []
      : groupChanges(history).map((group, index) => ({
          at: group.at,
          group,
          key: `r${String(group.revision)}-${String(index)}`,
          kind: "changes",
        }));
  const rank = (entry: TimelineEntry): number => (entry.kind === "changes" ? 0 : 1);
  const oldestFirst = [...done, ...said].toSorted(
    (left, right) =>
      Temporal.Instant.compare(instantOf(left.at), instantOf(right.at)) || rank(left) - rank(right),
  );
  return order === "oldest" ? oldestFirst : oldestFirst.toReversed();
}

/** One visit to a state, as a part of the time-in-state bar. */
interface StateVisit {
  readonly key: string;
  readonly state: string;
  readonly category: Category;
  readonly days: number;
  readonly from: string;
  /** `null` while it is the state the item is in now. */
  readonly to: string | null;
}

function visits(transitions: readonly TransitionOutput[]): readonly StateVisit[] {
  return transitions.map((transition, index) => ({
    category: transition.category,
    days: transition.days,
    from: transition.from,
    key: `${String(index)}-${transition.state}`,
    state: transition.state,
    to: transition.to,
  }));
}

const started: ReadonlySet<Category> = new Set(["InProgress", "Resolved", "Completed"]);

/** Working days from the first move into progress to now or to the end, or `null` for work never started. A finished
 * or removed item stops counting where it ended: the days of its last state, Completed or Removed, do not count. */
function workingDaysSinceStart(transitions: readonly TransitionOutput[]): number | null {
  const first = transitions.findIndex((transition) => started.has(transition.category));
  if (first === -1) {
    return null;
  }
  const since = transitions.slice(first);
  const last = since.at(-1);
  const counted =
    last !== undefined &&
    last.to === null &&
    (last.category === "Completed" || last.category === "Removed")
      ? since.slice(0, -1)
      : since;
  return counted.reduce((sum, transition) => sum + transition.days, 0);
}

/** A state's category, as the snapshot's states for the item's type say, else any type's, else unknown. */
function categoryOfState(
  snapshot: SnapshotOutput | undefined,
  type: string,
  state: string | null,
): Category {
  if (snapshot === undefined || state === null) {
    return "Unknown";
  }
  const own = snapshot.states.find((entry) => entry.type === type)?.states;
  const found =
    own?.find((option) => option.name === state) ??
    snapshot.states.flatMap((entry) => entry.states).find((option) => option.name === state);
  return found?.category ?? "Unknown";
}

/** The rows under the same parent, in id order, and the ones before and after this one. */
function siblingsOf(
  rows: readonly RowOutput[],
  row: RowOutput | undefined,
): {
  readonly previous: RowOutput | undefined;
  readonly next: RowOutput | undefined;
  readonly count: number;
} {
  if (row?.parent === null || row === undefined) {
    return { count: 0, next: undefined, previous: undefined };
  }
  const { parent } = row;
  const family = rows
    .filter((entry) => entry.parent === parent)
    .toSorted((left, right) => left.id - right.id);
  const at = family.findIndex((entry) => entry.id === row.id);
  return {
    count: family.length,
    next: at === -1 ? undefined : family[at + 1],
    previous: at <= 0 ? undefined : family[at - 1],
  };
}

type VoteMark = "approved" | "waiting" | "rejected" | "none";

/** A reviewer's vote in words and as a mark, as Azure DevOps numbers them. */
function voteOf(vote: number): { readonly mark: VoteMark; readonly words: string } {
  const votes: Readonly<Record<number, { readonly mark: VoteMark; readonly words: string }>> = {
    [-10]: { mark: "rejected", words: "rejected" },
    [-5]: { mark: "waiting", words: "waiting for the author" },
    0: { mark: "none", words: "no vote yet" },
    5: { mark: "approved", words: "approved with suggestions" },
    10: { mark: "approved", words: "approved" },
  };
  return votes[vote] ?? { mark: "none", words: `voted ${String(vote)}` };
}

/** A pull request's state as one word: draft, active, completed or abandoned. */
function pullRequestWord(status: string, draft: boolean): string {
  return draft && status === "active" ? "draft" : status;
}

/** A build that did not pass, as Azure DevOps words a build's status. */
function buildFailed(build: string | null): boolean {
  return (
    build !== null && ["failed", "rejected", "canceled", "cancelled"].includes(build.toLowerCase())
  );
}

/** A branch's short name, without `refs/heads/`. */
function branchName(name: string): string {
  return name.replace(/^refs\/heads\//u, "");
}

/** Whether the item has any code to show. */
function hasDevelopment(detail: {
  readonly pullRequests: readonly unknown[];
  readonly branches: readonly unknown[];
}): boolean {
  return detail.pullRequests.length > 0 || detail.branches.length > 0;
}

export {
  branchName,
  buildFailed,
  categoryOfState,
  groupChanges,
  hasDevelopment,
  pullRequestWord,
  siblingsOf,
  timeline,
  visits,
  voteOf,
  workingDaysSinceStart,
  type ChangeGroup,
  type StateVisit,
  type TimelineEntry,
  type TimelineFilter,
  type TimelineOrder,
  type VoteMark,
};
