/* One Inbox row: a dot and weight when unread, the item's id and title, its changes as readable pieces each behind an
 * icon of its kind (a state move with its states' dots, a pull request opened or merged, an assignment to a person,
 * a sprint move, comments), who made them and how long ago; and Done, Snooze and Mute as icon buttons with their
 * keys in tooltips, shown on the chosen or hovered row and always reachable by keyboard. */

import {
  ArrowRightIcon,
  Avatar,
  AvatarFallback,
  Button,
  CalendarIcon,
  CheckIcon,
  CircleCheckIcon,
  CircleXIcon,
  ClockIcon,
  EyeIcon,
  EyeOffIcon,
  Kbd,
  PencilIcon,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  UserIcon,
} from "@basis/ui";
import type { ReactElement, ReactNode } from "react";

import type { InboxRowOutput, RowOutput, TypeStatesOutput } from "#api/client.ts";
import { changedBy, piecesOf } from "#board/inbox-changes.ts";
import type { ChangePiece } from "#board/inbox-changes.ts";
import { initials, stateCategory } from "#board/rows.ts";
import { StateChip } from "#components/chips.tsx";
import { ItemLink, PersonLink, RelativeTime } from "#components/links.tsx";

function Piece({
  icon,
  children,
  title,
}: {
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly title?: string;
}): ReactElement {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5" title={title}>
      <span className="inline-flex shrink-0 text-muted-foreground">{icon}</span>
      {children}
    </span>
  );
}

const iconLook = "size-3.5";

const prIcons = {
  abandoned: <CircleXIcon className={iconLook} />,
  merged: <CircleCheckIcon className={iconLook} />,
  opened: <EyeIcon className={iconLook} />,
} as const;

function PieceView({
  piece,
  states,
  type,
}: {
  readonly piece: ChangePiece;
  readonly states: readonly TypeStatesOutput[];
  readonly type: string | undefined;
}): ReactElement {
  if (piece.kind === "state") {
    return (
      <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
        {piece.path.map((state, index) => (
          // A path can pass through a state twice, so its place keys it.
          <span key={`${String(index)}-${state}`} className="inline-flex items-center gap-1.5">
            {index === 0 ? null : (
              <>
                <ArrowRightIcon aria-hidden className="size-3 shrink-0" />
                <span className="sr-only">to</span>
              </>
            )}
            <StateChip state={state} category={stateCategory(states, type, state)} />
          </span>
        ))}
      </span>
    );
  }
  if (piece.kind === "assigned") {
    return (
      <Piece icon={<UserIcon className={iconLook} />}>
        {piece.to === null ? (
          "Unassigned"
        ) : (
          <>
            to <PersonLink name={piece.to} />
          </>
        )}
      </Piece>
    );
  }
  if (piece.kind === "sprint") {
    return <Piece icon={<CalendarIcon className={iconLook} />}>moved to {piece.to}</Piece>;
  }
  if (piece.kind === "comments") {
    return (
      <Piece icon={<PencilIcon className={iconLook} />}>
        {piece.count === 1 ? "1 comment" : `${String(piece.count)} comments`}
      </Piece>
    );
  }
  return (
    <Piece icon={prIcons[piece.what]} title={piece.title}>
      PR {piece.what}
    </Piece>
  );
}

function Who({ names }: { readonly names: readonly string[] }): ReactElement | null {
  const [first] = names;
  if (first === undefined) {
    return null;
  }
  return (
    <span className="flex shrink-0 -space-x-1" title={`By ${names.join(", ")}`}>
      {names.slice(0, 2).map((name) => (
        <Avatar key={name} size="sm" aria-hidden>
          <AvatarFallback>{initials(name)}</AvatarFallback>
        </Avatar>
      ))}
      <span className="sr-only">by {names.join(", ")}</span>
    </span>
  );
}

function Act({
  name,
  keys,
  icon,
  onAct,
}: {
  readonly name: string;
  readonly keys: string;
  readonly icon: ReactNode;
  readonly onAct: () => void;
}): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon-xs" aria-label={name} />}
        onClick={onAct}
      >
        {icon}
      </TooltipTrigger>
      <TooltipContent>
        <span className="flex items-center gap-2 proportional-nums">
          {name}
          <Kbd>{keys}</Kbd>
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

function RowActions({
  item,
  onAct,
}: {
  readonly item: number;
  readonly onAct: (action: "done" | "snooze" | "mute", item: number) => void;
}): ReactElement {
  return (
    <>
      <Act
        name="Done until its next change"
        keys="Shift E"
        icon={<CheckIcon />}
        onAct={() => {
          onAct("done", item);
        }}
      />
      <Act
        name="Snooze to the next working morning"
        keys="Shift H"
        icon={<ClockIcon />}
        onAct={() => {
          onAct("snooze", item);
        }}
      />
      <Act
        name="Mute until assigned to me"
        keys="Shift M"
        icon={<EyeOffIcon />}
        onAct={() => {
          onAct("mute", item);
        }}
      />
    </>
  );
}

const rowLooks = {
  chosen: "relative isolate flex items-start gap-3 rounded-sm bg-selection px-2 py-2 text-sm",
  plain:
    "group relative isolate flex items-start gap-3 rounded-sm px-2 py-2 text-sm hover:bg-muted",
} as const;

/** The actions: at the row's end on a narrow screen, always shown, since a touch has no hover; from `md`, over the
 * row's top right, shown on the chosen row, the hovered one, or while one has keyboard focus, and not to be hit while
 * hidden. */
const actionLooks = {
  chosen:
    "relative z-raised flex shrink-0 items-center gap-0.5 md:absolute md:top-1.5 md:right-2 md:rounded-sm md:bg-selection",
  plain:
    "relative z-raised flex shrink-0 items-center gap-0.5 md:pointer-events-none md:absolute md:top-1.5 md:right-2 md:rounded-sm md:bg-muted md:opacity-0 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:focus-within:pointer-events-auto md:focus-within:opacity-100",
} as const;

function InboxLine({
  row,
  item,
  states,
  chosen,
  onChoose,
  onAct,
}: {
  readonly row: InboxRowOutput;
  /** The work item's row, when the page holds it, for its type. */
  readonly item: RowOutput | undefined;
  readonly states: readonly TypeStatesOutput[];
  readonly chosen: boolean;
  readonly onChoose: (item: number) => void;
  readonly onAct: (action: "done" | "snooze" | "mute", item: number) => void;
}): ReactElement {
  return (
    <li data-item={row.item} className={rowLooks[chosen ? "chosen" : "plain"]}>
      <span className="flex h-5 w-2 shrink-0 items-center">
        {row.unread ? (
          <span className="size-2 rounded-full bg-info" title="Unread">
            <span className="sr-only">Unread</span>
          </span>
        ) : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="relative z-raised shrink-0">
            <ItemLink id={row.item} onChoose={onChoose} />
          </span>
          <button
            type="button"
            aria-current={chosen ? "true" : undefined}
            className={
              row.unread
                ? "min-w-0 rounded-sm text-left font-semibold after:absolute after:inset-0 md:truncate"
                : "min-w-0 rounded-sm text-left after:absolute after:inset-0 md:truncate"
            }
            onClick={() => {
              onChoose(row.item);
            }}
          >
            {row.title}
          </button>
        </span>
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="relative z-raised flex flex-wrap items-center gap-x-4 gap-y-1">
            {piecesOf(row.changes).map((piece) => (
              <PieceView key={piece.kind} piece={piece} states={states} type={item?.type} />
            ))}
          </span>
          <span className="ml-auto flex shrink-0 items-center gap-2 text-muted-foreground">
            <Who names={changedBy(row.changes)} />
            <RelativeTime value={row.latest} />
          </span>
        </span>
      </span>
      <span className={actionLooks[chosen ? "chosen" : "plain"]}>
        <RowActions item={row.item} onAct={onAct} />
      </span>
    </li>
  );
}

export { InboxLine };
