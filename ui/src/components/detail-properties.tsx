/* The item's other fields as a compact grid, label left and value right: each value edits on click as before, and a
 * quiet arrow beside it leads to Items filtered by it. Tags are chips, each its own filter link, with a remove button
 * each and one to add. */

import { Button, PlusIcon, XIcon } from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import type { RowOutput } from "#api/client.ts";
import { filterQuery, itemsSearch } from "#board/filters.ts";
import type { FilterField } from "#board/filters.ts";
import { leaf } from "#board/rows.ts";
import { CodeChip, PriorityChip, TypeIcon } from "#components/chips.tsx";
import { Editable, GoLink } from "#components/detail-section.tsx";
import type { DetailEdits } from "#components/detail-actions.ts";
import { RelativeTime } from "#components/links.tsx";
import { Amount } from "#components/viz/amount.tsx";

function Property({
  term,
  children,
}: {
  readonly term: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div className="group flex min-h-7 items-center gap-2">
      <dt className="w-20 shrink-0 text-xs text-muted-foreground">{term}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-1">{children}</dd>
    </div>
  );
}

/** The arrow to Items filtered by a field's value; finished work shows too, since the item may be finished. */
function FilterGo({
  field,
  value,
  label,
}: {
  readonly field: FilterField;
  readonly value: string | number | null;
  readonly label: string;
}): ReactElement {
  return (
    <GoLink
      label={label}
      target={{ search: itemsSearch(filterQuery(field, value), true), to: "/items" }}
    />
  );
}

/** One tag: a link to Items with it, and a button that removes it from the item when the details can edit. */
function Tag({
  tag,
  tags,
  edits,
}: {
  readonly tag: string;
  readonly tags: readonly string[];
  readonly edits: DetailEdits;
}): ReactElement {
  const edit = edits.onEdit;
  return (
    <span className="inline-flex min-h-8 max-w-full items-center rounded-sm border border-border text-xs">
      <Link
        to="/items"
        search={itemsSearch(filterQuery("tag", tag), true)}
        title={`Items tagged ${tag}`}
        className="inline-flex min-h-8 min-w-0 items-center truncate rounded-sm px-1.5 underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        {tag}
      </Link>
      {edit === undefined ? null : (
        <button
          type="button"
          aria-label={`Remove the tag ${tag}`}
          title={`Remove the tag ${tag}`}
          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => {
            edit("tags", tags.filter((other) => other !== tag).join("; "));
          }}
        >
          <XIcon aria-hidden className="size-3" />
        </button>
      )}
    </span>
  );
}

function Tags({
  row,
  edits,
}: {
  readonly row: RowOutput;
  readonly edits: DetailEdits;
}): ReactElement {
  const add = edits.onEditField;
  return (
    <>
      {row.tags.length === 0 && add === undefined ? (
        <span className="text-sm text-muted-foreground">None</span>
      ) : null}
      {row.tags.map((tag) => (
        <Tag key={tag} tag={tag} tags={row.tags} edits={edits} />
      ))}
      {add === undefined ? null : (
        <Button
          variant="ghost"
          size="xs"
          title="Edit tags"
          aria-label="Add a tag"
          onClick={() => {
            add("tags");
          }}
        >
          <PlusIcon data-icon="inline-start" />
          {row.tags.length === 0 ? "Add a tag" : "Tag"}
        </Button>
      )}
    </>
  );
}

function DetailProperties({
  row,
  edits,
}: {
  readonly row: RowOutput;
  readonly edits: DetailEdits;
}): ReactElement {
  return (
    <dl className="flex min-w-0 flex-col text-sm">
      <Property term="Type">
        <span className="inline-flex min-h-6 items-center px-2">
          <TypeIcon type={row.type} label />
        </span>
        <FilterGo field="type" value={row.type} label={`Items of type ${row.type}`} />
      </Property>
      <Property term="Priority">
        <Editable field="priority" edits={edits}>
          {row.priority === null ? (
            <span className="text-muted-foreground">None</span>
          ) : (
            <PriorityChip priority={row.priority} />
          )}
        </Editable>
        <FilterGo
          field="priority"
          value={row.priority}
          label={
            row.priority === null ? "Items with no priority" : `Items at P${String(row.priority)}`
          }
        />
      </Property>
      <Property term="Area">
        <Editable field="area" edits={edits}>
          <span className="truncate" title={row.area}>
            {leaf(row.area)}
          </span>
        </Editable>
        <FilterGo field="area" value={row.area} label={`Items in ${leaf(row.area)}`} />
      </Property>
      <Property term="Tags">
        <Tags row={row} edits={edits} />
      </Property>
      <Property term="Remaining">
        <span className="inline-flex min-h-6 items-center px-2 tabular-nums">
          {row.remaining === null ? (
            <span className="text-muted-foreground">—</span>
          ) : (
            <>
              <Amount value={row.remaining} /> h
            </>
          )}
        </span>
      </Property>
      <Property term="Code">
        <span className="inline-flex min-h-6 items-center px-2">
          {row.code === "none" ? (
            <span className="text-muted-foreground">None</span>
          ) : (
            <CodeChip code={row.code} />
          )}
        </span>
      </Property>
      <Property term="Created">
        <span className="inline-flex min-h-6 items-center px-2 text-muted-foreground">
          <RelativeTime value={row.createdAt} />
        </span>
      </Property>
      <Property term="Changed">
        <span className="inline-flex min-h-6 items-center px-2 text-muted-foreground">
          <RelativeTime value={row.changedAt} />
        </span>
      </Property>
    </dl>
  );
}

export { DetailProperties };
