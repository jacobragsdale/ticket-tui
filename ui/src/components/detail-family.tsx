/* The item's family as a small tree: its ancestors, each a step further in, then the item itself, then its children
 * with their progress. Each row is its type, its state's dot, a link that opens it (in the panel, when there is one)
 * and its assignee; under it, the children in Items and a new child. */

import {
  Avatar,
  AvatarFallback,
  Button,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  cn,
} from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { ItemDetailOutput, ItemRefOutput, RowOutput } from "#api/client.ts";
import { filterQuery, itemsSearch } from "#board/filters.ts";
import { initials } from "#board/rows.ts";
import { TypeIcon } from "#components/chips.tsx";
import { siblingsOf } from "#components/detail-model.ts";
import type { DetailEdits } from "#components/detail-actions.ts";
import { ItemLink } from "#components/links.tsx";
import { ChildrenProgress } from "#components/signals.tsx";

const dotLooks: Readonly<Record<RowOutput["category"], string>> = {
  Completed: "size-2 shrink-0 rounded-full bg-success",
  InProgress: "size-2 shrink-0 rounded-full bg-info",
  Proposed: "size-2 shrink-0 rounded-full border border-muted-foreground",
  Removed: "size-2 shrink-0 rounded-full bg-muted-foreground",
  Resolved: "size-2 shrink-0 rounded-full bg-primary",
  Unknown: "size-2 shrink-0 rounded-full border border-muted-foreground",
};

/** How far in a row of the tree sits. */
const depthLooks = ["pl-0", "pl-4", "pl-8", "pl-12", "pl-16"] as const;

function depthLook(depth: number): string {
  return depthLooks[Math.min(depth, depthLooks.length - 1)] ?? "pl-0";
}

/** A person's initials, a link to their page, named for a screen reader. */
function PersonDot({ name }: { readonly name: string | null | undefined }): ReactElement | null {
  if (name === null || name === undefined) {
    return null;
  }
  return (
    <Link
      to="/people/$name"
      params={{ name }}
      title={name}
      className="inline-flex size-8 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="sr-only">{name}</span>
      <Avatar size="sm" aria-hidden>
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
    </Link>
  );
}

function TreeRow({
  item,
  depth,
  current = false,
  row,
  onChoose,
}: {
  readonly item: ItemRefOutput;
  readonly depth: number;
  readonly current?: boolean;
  /** The item's row on the board, for its assignee, when the board holds it. */
  readonly row: RowOutput | undefined;
  readonly onChoose: ((id: number) => void) | undefined;
}): ReactElement {
  return (
    <li
      className={cn("flex min-h-7 min-w-0 items-center gap-1.5 text-sm", depthLook(depth))}
      aria-current={current ? "true" : undefined}
    >
      <TypeIcon type={item.type} />
      <span className={dotLooks[item.category]} title={item.state} />
      <span className="sr-only">{item.state}</span>
      <span className="min-w-0 flex-1 truncate">
        {current ? (
          <span className="font-medium">{item.title}</span>
        ) : (
          <ItemLink id={item.id} onChoose={onChoose}>
            {item.title}
          </ItemLink>
        )}
      </span>
      {row === undefined || row.childrenTotal === 0 || current ? null : (
        <span className="text-xs">
          <ChildrenProgress done={row.childrenDone} total={row.childrenTotal} />
        </span>
      )}
      <PersonDot name={row?.assignee} />
    </li>
  );
}

/** How many children the tree lists before "and N more". */
const childrenShown = 8;

const categoryOrder: Readonly<Record<RowOutput["category"], number>> = {
  Completed: 3,
  InProgress: 0,
  Proposed: 2,
  Removed: 4,
  Resolved: 1,
  Unknown: 2,
};

/** Children with the work in progress first and the finished last, each kind in the server's order. */
function openFirst(children: readonly ItemRefOutput[]): readonly ItemRefOutput[] {
  return children.toSorted(
    (left, right) => categoryOrder[left.category] - categoryOrder[right.category],
  );
}

/** The items either side of this one under the same parent, each opening in the same place. */
function Siblings({
  row,
  byId,
  onChoose,
}: {
  readonly row: RowOutput;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly onChoose: ((id: number) => void) | undefined;
}): ReactElement | null {
  const { previous, next, count } = siblingsOf([...byId.values()], row);
  if (count < 2) {
    return null;
  }
  return (
    <nav
      aria-label="Siblings"
      className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground"
    >
      <span className="shrink-0">Siblings</span>
      <span className="flex min-w-0 flex-1 items-center gap-1">
        <ChevronLeftIcon aria-hidden className="size-3 shrink-0" />
        {previous === undefined ? (
          <span>none</span>
        ) : (
          <span className="min-w-0 truncate" title={`Previous sibling: ${previous.title}`}>
            <ItemLink id={previous.id} onChoose={onChoose}>
              {previous.title}
            </ItemLink>
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 items-center justify-end gap-1">
        {next === undefined ? (
          <span>none</span>
        ) : (
          <span className="min-w-0 truncate" title={`Next sibling: ${next.title}`}>
            <ItemLink id={next.id} onChoose={onChoose}>
              {next.title}
            </ItemLink>
          </span>
        )}
        <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
      </span>
    </nav>
  );
}

function DetailFamily({
  detail,
  byId,
  edits,
  onChoose,
}: {
  readonly detail: ItemDetailOutput;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly edits: DetailEdits;
  readonly onChoose: ((id: number) => void) | undefined;
}): ReactElement {
  const { row } = detail;
  const depth = detail.ancestors.length;
  const self: ItemRefOutput = {
    category: row.category,
    id: row.id,
    state: row.state,
    title: row.title,
    type: row.type,
  };
  const newChild = edits.onNewChild;
  const children = openFirst(detail.children);
  const shown = children.slice(0, childrenShown);
  const hidden = children.length - shown.length;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <ul aria-label="Family" className="flex min-w-0 flex-col">
        {detail.ancestors.map((item, index) => (
          <TreeRow
            key={item.id}
            item={item}
            depth={index}
            row={byId.get(item.id)}
            onChoose={onChoose}
          />
        ))}
        <TreeRow item={self} depth={depth} current row={row} onChoose={onChoose} />
        {shown.map((item) => (
          <TreeRow
            key={item.id}
            item={item}
            depth={depth + 1}
            row={byId.get(item.id)}
            onChoose={onChoose}
          />
        ))}
        {hidden > 0 ? (
          <li className={cn("flex min-h-7 items-center text-xs", depthLook(depth + 1))}>
            <Link
              to="/items"
              search={itemsSearch(filterQuery("parent", row.id), true)}
              className="inline-flex min-h-8 items-center text-muted-foreground underline-offset-2 hover:underline"
            >
              and {hidden} more
            </Link>
          </li>
        ) : null}
      </ul>
      <Siblings row={row} byId={byId} onChoose={onChoose} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {row.childrenTotal === 0 ? (
          <span className="text-muted-foreground">No children</span>
        ) : (
          <>
            <ChildrenProgress done={row.childrenDone} total={row.childrenTotal} />
            <Link
              to="/items"
              search={itemsSearch(filterQuery("parent", row.id), true)}
              className="inline-flex min-h-8 items-center text-primary underline-offset-2 hover:underline"
            >
              Open children in Items
            </Link>
          </>
        )}
        {newChild === undefined ? null : (
          <Button
            variant="ghost"
            size="xs"
            title="New child (N)"
            className="ml-auto"
            onClick={newChild}
          >
            <PlusIcon data-icon="inline-start" />
            New child
          </Button>
        )}
      </div>
    </div>
  );
}

export { DetailFamily, PersonDot };
