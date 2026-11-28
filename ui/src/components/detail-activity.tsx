/* The item's comments and field changes as one timeline: who, when, and what, a comment as a bubble of prose and a
 * revision's changes as quiet lines, `State: Doing → Done` with the states' dots. A switch puts the newest or the
 * oldest first and a filter keeps comments or changes; the comment composer sits at its head. */

import {
  ArrowUpDownIcon,
  Avatar,
  AvatarFallback,
  Button,
  cn,
  Spinner,
  ToggleGroup,
  ToggleGroupItem,
} from "@basis/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import type { ChangeOutput, ItemDetailOutput, SnapshotOutput } from "#api/client.ts";
import { initials } from "#board/rows.ts";
import { StateChip } from "#components/chips.tsx";
import { Composer } from "#components/composer.tsx";
import { useReturnFocus } from "#components/return-focus.ts";
import { categoryOfState, timeline } from "#components/detail-model.ts";
import type {
  ChangeGroup,
  TimelineEntry,
  TimelineFilter,
  TimelineOrder,
} from "#components/detail-model.ts";
import { Section } from "#components/detail-section.tsx";
import type { DetailEdits } from "#components/detail-actions.ts";
import { PersonLink, RelativeTime } from "#components/links.tsx";

/** The order and filter chosen, kept while the app is open, as a section's fold is. */
const chosen: { order: TimelineOrder; filter: TimelineFilter } = { filter: "all", order: "newest" };

function Who({ name }: { readonly name: string | null }): ReactElement {
  return name === null ? (
    <span className="text-muted-foreground">Someone</span>
  ) : (
    <span className="font-medium">
      <PersonLink name={name} avatar={false} />
    </span>
  );
}

function Face({ name }: { readonly name: string | null }): ReactElement {
  return (
    <Avatar size="sm" aria-hidden className="mt-0.5 shrink-0">
      <AvatarFallback>{name === null ? "?" : initials(name)}</AvatarFallback>
    </Avatar>
  );
}

/** A field's value in a change line: a state with its dot, else the text, cut to one line with the whole in its
 * title; nothing as a dash. */
function Value({
  change,
  value,
  type,
  snapshot,
}: {
  readonly change: ChangeOutput;
  readonly value: string | null;
  readonly type: string;
  readonly snapshot: SnapshotOutput | undefined;
}): ReactElement {
  if (value === null || value === "") {
    return <span className="text-muted-foreground">—</span>;
  }
  if (change.field === "State") {
    return <StateChip state={value} category={categoryOfState(snapshot, type, value)} />;
  }
  return (
    <span className="max-w-48 min-w-0 truncate" title={value}>
      {value}
    </span>
  );
}

function Changes({
  group,
  type,
  snapshot,
}: {
  readonly group: ChangeGroup;
  readonly type: string;
  readonly snapshot: SnapshotOutput | undefined;
}): ReactElement {
  return (
    <li className="flex min-w-0 gap-2 text-xs">
      <Face name={group.by} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-h-6 min-w-0 items-center gap-1.5 text-muted-foreground">
          <Who name={group.by} />
          <span>changed</span>
          <span className="ml-auto">
            <RelativeTime value={group.at} />
          </span>
        </span>
        <ul className="flex min-w-0 flex-col gap-0.5">
          {group.changes.map((change) => (
            <li
              key={change.field}
              className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-muted-foreground"
            >
              <span>{change.field}:</span>
              <Value change={change} value={change.oldValue} type={type} snapshot={snapshot} />
              <span aria-label="to">→</span>
              <span className="text-foreground">
                <Value change={change} value={change.newValue} type={type} snapshot={snapshot} />
              </span>
            </li>
          ))}
        </ul>
      </div>
    </li>
  );
}

function Entry({
  entry,
  type,
  snapshot,
}: {
  readonly entry: TimelineEntry;
  readonly type: string;
  readonly snapshot: SnapshotOutput | undefined;
}): ReactElement {
  if (entry.kind === "changes") {
    return <Changes group={entry.group} type={type} snapshot={snapshot} />;
  }
  const { comment } = entry;
  return (
    <li className="flex min-w-0 gap-2">
      <Face name={comment.author} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-h-6 min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Who name={comment.author} />
          <span>commented</span>
          <span className="ml-auto">
            <RelativeTime value={comment.createdAt} />
          </span>
        </span>
        <p className="rounded-md bg-muted px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap">
          {comment.text}
        </p>
      </div>
    </li>
  );
}

/** "Add a comment…", or the composer once it is opened; `last` draws it after the timeline, as the oldest-first order
 * reads, without drawing it anew, so a draft survives the order's flip. */
function CommentBox({
  edits,
  last,
}: {
  readonly edits: DetailEdits;
  readonly last: boolean;
}): ReactElement | null {
  const [open, setOpen] = useState(false);
  const trigger = useReturnFocus(open);
  const post = edits.onComment;
  if (post === undefined) {
    return null;
  }
  return open ? (
    <div className={last ? "order-last" : undefined}>
      <Composer
        label="Comment"
        initial=""
        action="Post"
        onCancel={() => {
          setOpen(false);
        }}
        onSave={(text) => {
          setOpen(false);
          post(text);
        }}
      />
    </div>
  ) : (
    <button
      ref={trigger}
      type="button"
      className={cn(
        last && "order-last",
        "flex min-h-8 w-full cursor-text items-center rounded-md border border-border px-3 text-left text-sm text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
      )}
      onClick={() => {
        setOpen(true);
      }}
    >
      Add a comment…
    </button>
  );
}

const filterWords: Readonly<Record<TimelineFilter, string>> = {
  all: "All",
  changes: "Changes",
  comments: "Comments",
};

function DetailActivity({
  detail,
  snapshot,
  edits,
  folds,
}: {
  readonly detail: ItemDetailOutput;
  readonly snapshot: SnapshotOutput | undefined;
  readonly edits: DetailEdits;
  readonly folds: boolean;
}): ReactElement {
  const [order, setOrder] = useState(chosen.order);
  const [filter, setFilter] = useState(chosen.filter);
  const entries = timeline(detail.comments, detail.history, order, filter);
  return (
    <Section
      name="activity"
      title="Activity"
      folds={folds}
      aside={
        detail.detailsLoading ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Spinner aria-hidden />
            reading comments and history
          </span>
        ) : null
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          aria-label="Show"
          variant="outline"
          size="sm"
          value={[filter]}
          onValueChange={(next) => {
            const [value] = next;
            if (value === "all" || value === "comments" || value === "changes") {
              chosen.filter = value;
              setFilter(value);
            }
          }}
        >
          {(["all", "comments", "changes"] as const).map((value) => (
            <ToggleGroupItem key={value} value={value}>
              {filterWords[value]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button
          variant="ghost"
          size="xs"
          className="ml-auto"
          title={
            order === "newest"
              ? "Newest first: show the oldest first"
              : "Oldest first: show the newest first"
          }
          onClick={() => {
            const next = order === "newest" ? "oldest" : "newest";
            chosen.order = next;
            setOrder(next);
          }}
        >
          <ArrowUpDownIcon data-icon="inline-start" />
          {order === "newest" ? "Newest" : "Oldest"}
        </Button>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <CommentBox edits={edits} last={order === "oldest"} />
        {entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {detail.detailsLoading
              ? "Nothing read yet."
              : `No ${filter === "all" ? "comments or changes" : filter} yet.`}
          </p>
        ) : (
          <ol aria-label="Timeline" className="flex min-w-0 flex-col gap-3">
            {entries.map((entry) => (
              <Entry key={entry.key} entry={entry} type={detail.row.type} snapshot={snapshot} />
            ))}
          </ol>
        )}
      </div>
    </Section>
  );
}

export { DetailActivity };
