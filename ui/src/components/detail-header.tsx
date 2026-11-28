/* The top of the details: the item's ancestors as a trail above it, each opening that item; its type, its id (a
 * click copies it) and its title, which a click edits; and on the next line the three fields changed most, state,
 * assignee and sprint, each opening its picker on click with a quiet arrow beside it to where it leads; then the
 * signals that call for a look: blocked, carried, untouched. */

import {
  Avatar,
  AvatarFallback,
  Button,
  CalendarIcon,
  ChevronRightIcon,
  PencilIcon,
} from "@basis/ui";
import type { ReactElement } from "react";

import type { ItemDetailOutput, RowOutput } from "#api/client.ts";
import { filterQuery, itemsSearch } from "#board/filters.ts";
import { initials, leaf } from "#board/rows.ts";
import { isSprint } from "#board/sprint.ts";
import { useSnapshotNow } from "#board/store.ts";
import { StateChip, TypeIcon } from "#components/chips.tsx";
import { copyText, personTarget, sprintTarget } from "#components/detail-actions.ts";
import type { DetailEdits } from "#components/detail-actions.ts";
import { Editable, GoLink } from "#components/detail-section.tsx";
import { ItemLink, PersonLink } from "#components/links.tsx";
import { Blocked, Carried, Untouched } from "#components/signals.tsx";

/** The ancestors, root first, each a link that opens it (in the panel, when there is one). */
function Trail({
  ancestors,
  onChoose,
}: {
  readonly ancestors: ItemDetailOutput["ancestors"];
  readonly onChoose: ((id: number) => void) | undefined;
}): ReactElement | null {
  if (ancestors.length === 0) {
    return null;
  }
  return (
    <nav aria-label="Parents">
      <ol className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
        {ancestors.map((item, index) => (
          <li key={item.id} className="flex min-h-target min-w-0 items-center gap-1">
            {index === 0 ? null : <ChevronRightIcon aria-hidden className="size-3 shrink-0" />}
            <TypeIcon type={item.type} />
            <span className="min-w-0 truncate">
              <ItemLink id={item.id} onChoose={onChoose}>
                {item.title}
              </ItemLink>
            </span>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** State, assignee and sprint: each a button that opens its picker, and an arrow to where it leads. */
function KeyFields({
  row,
  edits,
}: {
  readonly row: RowOutput;
  readonly edits: DetailEdits;
}): ReactElement {
  const sprint = isSprint(
    useSnapshotNow()?.iterations.find((entry) => entry.path === row.iteration),
  );
  const finished = row.category === "Completed" || row.category === "Removed";
  return (
    <div className="-ml-2 flex flex-wrap items-center gap-x-1 gap-y-1 text-sm">
      <span className="group inline-flex min-w-0 items-center">
        <Editable field="state" edits={edits} label="Change state (S)">
          <StateChip state={row.state} category={row.category} />
        </Editable>
        <GoLink
          label={`Items in ${row.state}`}
          target={{ search: itemsSearch(filterQuery("state", row.state), finished), to: "/items" }}
        />
      </span>
      <span className="group inline-flex min-w-0 items-center">
        {edits.onEditField === undefined ? (
          <PersonLink name={row.assignee} />
        ) : (
          <Editable field="assignee" edits={edits} label="Change assignee (a)">
            {row.assignee === null ? (
              <span className="text-muted-foreground">Unassigned</span>
            ) : (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Avatar size="sm" aria-hidden>
                  <AvatarFallback>{initials(row.assignee)}</AvatarFallback>
                </Avatar>
                <span className="truncate">{row.assignee}</span>
              </span>
            )}
          </Editable>
        )}
        {/* Read-only, the name is the link already. */}
        {edits.onEditField === undefined ? null : (
          <GoLink
            label={row.assignee === null ? "Unassigned items" : `${row.assignee}'s page`}
            target={personTarget(row.assignee)}
          />
        )}
      </span>
      <span className="group inline-flex min-w-0 items-center">
        <Editable field="iteration" edits={edits} label="Change sprint">
          <span className="inline-flex items-center gap-1.5">
            <span className="text-muted-foreground">
              <CalendarIcon aria-hidden className="size-3.5" />
            </span>
            {leaf(row.iteration)}
          </span>
        </Editable>
        <GoLink
          label={sprint ? `Go to ${leaf(row.iteration)}` : `Items in ${leaf(row.iteration)}`}
          target={sprintTarget(row.iteration, sprint)}
        />
      </span>
    </div>
  );
}

/** The item's type, id, title and key fields, under its ancestors. `title` false leaves the title to the page's own
 * heading, keeping its edit button. */
function DetailHeader({
  detail,
  edits,
  onChoose,
  title = true,
}: {
  readonly detail: ItemDetailOutput;
  readonly edits: DetailEdits;
  readonly onChoose: ((id: number) => void) | undefined;
  readonly title?: boolean;
}): ReactElement {
  const { row } = detail;
  const editTitle = edits.onEditField;
  return (
    <header className="flex min-w-0 flex-col gap-1.5">
      <Trail ancestors={detail.ancestors} onChoose={onChoose} />
      <div className="flex min-w-0 items-start gap-1.5">
        <span className="flex h-8 items-center">
          <TypeIcon type={row.type} />
        </span>
        <button
          type="button"
          title="Copy the id (y)"
          aria-label={`Copy the id ${String(row.id)}`}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center rounded-sm px-0.5 text-sm text-muted-foreground tabular-nums outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => {
            copyText(String(row.id), "Id");
          }}
        >
          {row.id}
        </button>
        {title ? (
          <h2 className="min-w-0 flex-1 pt-1 text-base leading-snug font-semibold">{row.title}</h2>
        ) : null}
        {editTitle === undefined ? null : (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Edit title"
            title="Edit title"
            onClick={() => {
              editTitle("title");
            }}
          >
            <PencilIcon />
          </Button>
        )}
        {title ? null : <span className="flex-1" />}
      </div>
      <KeyFields row={row} edits={edits} />
      {row.blocked || row.carried > 0 || row.untouched ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <Blocked row={row} />
          {row.carried > 0 ? (
            <span className="inline-flex items-center gap-1">
              <Carried row={row} />
              <span className="text-muted-foreground">
                carried through {row.carried} sprint{row.carried === 1 ? "" : "s"}
              </span>
            </span>
          ) : null}
          <Untouched row={row} />
        </div>
      ) : null}
    </header>
  );
}

export { DetailHeader };
