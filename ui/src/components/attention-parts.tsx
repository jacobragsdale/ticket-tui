/* One Attention line as a row that reads at a glance: the item's age, its id and title, each reason as its own short
 * chip in its tone (the server's words in its title), wrapping rather than truncating, and the assignee when the
 * list is not grouped by person. A person's own entry, over the limit or idle, is a row of its own with their
 * avatar. Ack and Snooze are icon buttons with tooltips, shown on the chosen or hovered row and always reachable by
 * keyboard; a snoozed or acknowledged line offers Bring back instead. Also the folded lists of snoozed and
 * acknowledged entries, which a person's page shows. */

import {
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@basis/ui";
import type { ReactElement } from "react";

import type { AttentionEntryOutput, RowOutput } from "#api/client.ts";
import { chipOf, linesOf, personal } from "#board/attention.ts";
import type { ChipTone, Line } from "#board/attention.ts";
import { initials } from "#board/rows.ts";
import { LineActions } from "#components/attention-actions.tsx";
import { ItemLink, PersonLink } from "#components/links.tsx";
import { AgeMeter } from "#components/signals.tsx";

const chipVariants: Readonly<Record<ChipTone, "destructive" | "warning" | "secondary">> = {
  destructive: "destructive",
  quiet: "secondary",
  warning: "warning",
};

/** One reason as a short chip in its tone, the server's words in its title and for a screen reader. */
function ReasonChip({ entry }: { readonly entry: AttentionEntryOutput }): ReactElement {
  const chip = chipOf(entry);
  return (
    <Badge variant={chipVariants[chip.tone]} title={chip.title}>
      <span aria-hidden>{chip.text}</span>
      <span className="sr-only">{chip.title}</span>
    </Badge>
  );
}

const rowLooks = {
  chosen: "relative isolate flex items-start gap-3 rounded-sm bg-selection px-2 py-1.5 text-sm",
  plain:
    "group relative isolate flex items-start gap-3 rounded-sm px-2 py-1.5 text-sm hover:bg-muted",
} as const;

/** The actions: always shown on a narrow screen, since a touch has no hover; from `md`, shown on the chosen row, the
 * hovered one, or while one has keyboard focus, and not to be hit while hidden. */
const actionLooks = {
  chosen: "relative z-raised flex shrink-0 items-center gap-0.5",
  plain:
    "relative z-raised flex shrink-0 items-center gap-0.5 md:pointer-events-none md:opacity-0 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:focus-within:pointer-events-auto md:focus-within:opacity-100",
} as const;

/** A person's own entry: their avatar and name, and what is wrong in words. */
function PersonLine({
  line,
  chosen,
  choose,
}: {
  readonly line: Line;
  readonly chosen: boolean;
  readonly choose: (line: Line) => void;
}): ReactElement {
  const person = line.entries[0]?.person ?? "";
  return (
    <li data-line={line.key} className={rowLooks[chosen ? "chosen" : "plain"]}>
      <span className="flex w-16 shrink-0 justify-end pt-0.5">
        <Avatar size="sm" aria-hidden>
          <AvatarFallback>{initials(person)}</AvatarFallback>
        </Avatar>
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          aria-pressed={chosen}
          className="rounded-sm text-left after:absolute after:inset-0"
          onClick={() => {
            choose(line);
          }}
        >
          {person}
        </button>
        {line.entries.map((entry) => (
          <ReasonChip key={entry.reason} entry={entry} />
        ))}
      </span>
      <span className={actionLooks[chosen ? "chosen" : "plain"]}>
        <LineActions line={line} />
      </span>
    </li>
  );
}

/** One line of Attention: an item's row, or a person's own. `showPerson` adds the assignee, as when the list is
 * grouped by reason. */
function AttentionRow({
  line,
  row,
  chosen,
  choose,
  showPerson = false,
}: {
  readonly line: Line;
  readonly row: RowOutput | undefined;
  readonly chosen: boolean;
  readonly choose: (line: Line) => void;
  readonly showPerson?: boolean;
}): ReactElement | null {
  const [first] = line.entries;
  if (first === undefined) {
    return null;
  }
  if (personal(first) || first.item === null) {
    return <PersonLine line={line} chosen={chosen} choose={choose} />;
  }
  const id = first.item;
  return (
    <li data-line={line.key} className={rowLooks[chosen ? "chosen" : "plain"]}>
      <span className="flex w-16 shrink-0 justify-end pt-0.5 text-xs">
        {row === undefined ? null : <AgeMeter row={row} />}
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="relative z-raised">
          <ItemLink
            id={id}
            onChoose={() => {
              choose(line);
            }}
          />
        </span>
        <button
          type="button"
          aria-pressed={chosen}
          className="min-w-0 rounded-sm text-left after:absolute after:inset-0"
          onClick={() => {
            choose(line);
          }}
        >
          {row?.title ?? `Work item ${String(id)}`}
        </button>
        {line.entries.map((entry) => (
          <ReasonChip key={entry.reason} entry={entry} />
        ))}
        {showPerson ? (
          <span className="relative z-raised text-xs text-muted-foreground">
            <PersonLink name={first.person === "Unassigned" ? null : first.person} />
          </span>
        ) : null}
      </span>
      <span className={actionLooks[chosen ? "chosen" : "plain"]}>
        <LineActions line={line} />
      </span>
    </li>
  );
}

/** A line as the person page lists it: the same row, without the assignee. */
function EntryLine({
  line,
  row,
  chosen,
  choose,
}: {
  readonly line: Line;
  readonly row: RowOutput | undefined;
  readonly chosen: boolean;
  readonly choose: (line: Line) => void;
}): ReactElement | null {
  return <AttentionRow line={line} row={row} chosen={chosen} choose={choose} />;
}

function Folded({
  title,
  entries,
  byId,
  choose,
}: {
  readonly title: string;
  readonly entries: readonly AttentionEntryOutput[];
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly choose: (line: Line) => void;
}): ReactElement | null {
  if (entries.length === 0) {
    return null;
  }
  return (
    <Collapsible>
      <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
        {title} ({entries.length})
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="flex flex-col">
          {linesOf(entries).map((line) => (
            <EntryLine
              key={line.key}
              line={line}
              row={
                line.entries[0]?.item === null ? undefined : byId.get(line.entries[0]?.item ?? 0)
              }
              chosen={false}
              choose={choose}
            />
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

export { AttentionRow, EntryLine, Folded, ReasonChip };
