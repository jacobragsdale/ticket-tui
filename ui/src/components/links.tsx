/* Every entity the board shows, as a link, the same way everywhere: a person to their page, a work item to its page
 * (or the page's peek panel), a sprint to Sprint, any other value to Items filtered by it, and a time as how long ago
 * it was. A link is quiet, in its text's own colour and underlined on hover, with the browser's focus ring; a person,
 * an item and a sprint each preview what the link leads to in a hover card, which a pointer or keyboard focus opens,
 * and following the link reaches everything the card shows. */

import {
  Avatar,
  AvatarFallback,
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  defaultZone,
} from "@basis/ui";
import { relativeTime } from "@basis/ui/dates";
import { Link } from "@tanstack/react-router";
import type { MouseEvent, ReactElement, ReactNode } from "react";

import { filterQuery, itemsSearch } from "#board/filters.ts";
import type { FilterField } from "#board/filters.ts";
import { initials, leaf } from "#board/rows.ts";
import { useSnapshotNow } from "#board/store.ts";
import { ItemCard, PersonCard, SprintCard } from "#components/link-cards.tsx";

/** A link's text: its own colour, underlined while the pointer is on it. */
const linkLooks = {
  id: "text-muted-foreground tabular-nums underline-offset-2 hover:underline",
  muted: "truncate text-muted-foreground underline-offset-2 hover:underline",
  plain: "truncate underline-offset-2 hover:underline",
} as const;

/** A person: their initials and name, to their page, with their load in a hover card. `null` is nobody: "Unassigned",
 * to Items' unassigned work. */
function PersonLink({
  name,
  avatar = true,
  size = "sm",
}: {
  readonly name: string | null;
  /** Whether the initials show before the name; by default they do. */
  readonly avatar?: boolean;
  /** `sm` for a table cell or a line of metadata, in the text's own size; `default` for a heading, a size larger. */
  readonly size?: "sm" | "default";
}): ReactElement {
  return (
    <HoverCard>
      <HoverCardTrigger
        className="inline-flex min-h-6 max-w-full min-w-0 items-center align-middle"
        render={
          name === null ? (
            <Link to="/items" search={itemsSearch(filterQuery("assignee", null))} />
          ) : (
            <Link to="/people/$name" params={{ name }} />
          )
        }
      >
        <span
          className={
            size === "sm"
              ? "inline-flex max-w-full min-w-0 items-center gap-1.5 align-middle"
              : "inline-flex max-w-full min-w-0 items-center gap-2 align-middle text-base"
          }
        >
          {avatar && name !== null ? (
            <Avatar size="sm" aria-hidden>
              <AvatarFallback>{initials(name)}</AvatarFallback>
            </Avatar>
          ) : null}
          <span className={name === null ? linkLooks.muted : linkLooks.plain}>
            {name ?? "Unassigned"}
          </span>
        </span>
      </HoverCardTrigger>
      <HoverCardContent>
        <PersonCard name={name} />
      </HoverCardContent>
    </HoverCard>
  );
}

/** Whether a click is a plain one, which a page may take for itself, rather than one that opens a new tab. */
function plainClick(event: MouseEvent): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** A work item: its id, tabular and muted, or the children given, to its page, with its row in a hover card. With
 * `onChoose`, a plain click chooses the item instead, for a page that shows it in its peek panel; a click that opens a
 * new tab still goes to the page. */
function ItemLink({
  id,
  children,
  onChoose,
}: {
  readonly id: number;
  readonly children?: ReactNode;
  readonly onChoose?: ((id: number) => void) | undefined;
}): ReactElement {
  const handleClick = (event: MouseEvent): void => {
    if (onChoose !== undefined && plainClick(event)) {
      event.preventDefault();
      onChoose(id);
    }
  };
  return (
    <HoverCard>
      <HoverCardTrigger
        className="inline-flex min-h-6 max-w-full min-w-0 items-center align-middle"
        render={<Link to="/items/$id" params={{ id: String(id) }} onClick={handleClick} />}
      >
        <span className={children === undefined ? linkLooks.id : linkLooks.plain}>
          {children ?? id}
        </span>
      </HoverCardTrigger>
      <HoverCardContent className="w-80">
        <ItemCard id={id} />
      </HoverCardContent>
    </HoverCard>
  );
}

/** A sprint: its last segment, or the children given, to Sprint on that sprint, with its dates and whether it is
 * current, past or future in a hover card. The backlog, and any path that is no sprint, goes to Items filtered by it
 * instead. */
function SprintLink({
  path,
  children,
}: {
  readonly path: string;
  readonly children?: ReactNode;
}): ReactElement {
  const iteration = useSnapshotNow()?.iterations.find((entry) => entry.path === path);
  const sprint =
    iteration !== undefined && iteration.bucket !== "backlog" && iteration.bucket !== null;
  return (
    <HoverCard>
      <HoverCardTrigger
        className="inline-flex min-h-6 max-w-full min-w-0 items-center align-middle"
        render={
          sprint ? (
            <Link to="/sprint" search={{ path }} />
          ) : (
            <Link to="/items" search={itemsSearch(filterQuery("iteration", path))} />
          )
        }
      >
        <span className={linkLooks.plain}>{children ?? leaf(path)}</span>
      </HoverCardTrigger>
      <HoverCardContent>
        <SprintCard iteration={iteration} path={path} />
      </HoverCardContent>
    </HoverCard>
  );
}

/** A value of a field, to Items filtered by it: an area, a tag, a state, a type, a priority, a parent or a person.
 * The text is the children, else the value, an area or iteration path by its last segment. `finished` shows finished
 * work too, as a link to a finished state needs. */
function FilterLink({
  field,
  value,
  children,
  finished,
}: {
  readonly field: FilterField;
  readonly value: string | number | null;
  readonly children?: ReactNode;
  readonly finished?: boolean;
}): ReactElement {
  const text =
    field === "area" || field === "iteration" ? leaf(String(value ?? "")) : String(value ?? "—");
  return (
    <Link
      to="/items"
      search={itemsSearch(filterQuery(field, value), finished)}
      className="inline-flex min-h-6 max-w-full min-w-0 items-center align-middle"
    >
      <span className={linkLooks.plain}>{children ?? text}</span>
    </Link>
  );
}

/** A time as how long ago it was, "3d ago", in a `<time>` whose title gives the time itself, in the display zone
 * `DateTime` shows. */
function RelativeTime({ value }: { readonly value: string }): ReactElement {
  const then = Temporal.Instant.from(value);
  const at = then
    .toZonedDateTimeISO(defaultZone)
    .toPlainDateTime()
    .toString({ smallestUnit: "minute" })
    .replace("T", " ");
  return (
    <time dateTime={value} title={at} className="whitespace-nowrap">
      {relativeTime(then, { style: "narrow" })}
    </time>
  );
}

export { FilterLink, ItemLink, PersonLink, RelativeTime, SprintLink };
