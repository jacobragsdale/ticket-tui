/* A person's "since yesterday": what changed on their work, by day, newest first. Each line has an icon for its kind,
 * the item's id and title (which choose it for the peek panel), what happened (a state move as its two states with
 * their dots), who did it when it was someone else, and how long ago. */

import {
  ArrowRightIcon,
  CalendarIcon,
  CircleCheckIcon,
  CircleXIcon,
  EyeIcon,
  PencilIcon,
  UserIcon,
  defaultZone,
} from "@basis/ui";
import type { ReactElement } from "react";

import type { ItemChangeOutput, PersonOutput, RowOutput, SnapshotOutput } from "#api/client.ts";
import type { PersonWords } from "#board/people.ts";
import { byDay, moveOf } from "#board/person-feed.ts";
import { StateChip } from "#components/chips.tsx";
import { ItemLink, PersonLink, RelativeTime } from "#components/links.tsx";
import { dayOf, longDay } from "#components/viz/scale.ts";

const icon = "size-3.5";

function KindGlyph({ change }: { readonly change: ItemChangeOutput }): ReactElement {
  switch (change.kind) {
    case "state": {
      return <ArrowRightIcon className={icon} aria-label="State" />;
    }
    case "assigned": {
      return <UserIcon className={icon} aria-label="Assigned" />;
    }
    case "sprint": {
      return <CalendarIcon className={icon} aria-label="Sprint" />;
    }
    case "comments": {
      return <PencilIcon className={icon} aria-label="Comments" />;
    }
    case "prOpened": {
      return <EyeIcon className={icon} aria-label="Pull request opened" />;
    }
    case "prClosed": {
      return change.text.startsWith("merged") ? (
        <CircleCheckIcon className={icon} aria-label="Pull request merged" />
      ) : (
        <CircleXIcon className={icon} aria-label="Pull request closed" />
      );
    }
    default: {
      return <ArrowRightIcon className={icon} aria-hidden />;
    }
  }
}

function KindIcon({ change }: { readonly change: ItemChangeOutput }): ReactElement {
  return (
    <span className="flex shrink-0 text-muted-foreground">
      <KindGlyph change={change} />
    </span>
  );
}

function What({
  snapshot,
  change,
  row,
}: {
  readonly snapshot: SnapshotOutput;
  readonly change: ItemChangeOutput;
  readonly row: RowOutput | undefined;
}): ReactElement {
  const move = moveOf(snapshot, change, row);
  if (move !== undefined) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <StateChip state={move.from.state} category={move.from.category} />
        <span aria-label="to">→</span>
        <StateChip state={move.to.state} category={move.to.category} />
      </span>
    );
  }
  const words: Readonly<Record<ItemChangeOutput["kind"], string>> = {
    assigned: `assigned to ${change.text}`,
    comments: change.text === "1" ? "a comment" : `${change.text} comments`,
    prClosed: `pull request ${change.text.split(":")[0] ?? "closed"}`,
    prOpened: "pull request opened",
    sprint: `moved to ${change.text}`,
    state: change.text,
  };
  return <span className="truncate">{words[change.kind]}</span>;
}

function PersonFeed({
  snapshot,
  person,
  byId,
  words,
  choose,
}: {
  readonly snapshot: SnapshotOutput;
  readonly person: PersonOutput;
  readonly byId: ReadonlyMap<number, RowOutput>;
  readonly words: PersonWords;
  readonly choose: (id: number) => void;
}): ReactElement {
  if (person.changes.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">Nothing changed on {words.possessive} work.</p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {byDay(person.changes, defaultZone).map(({ day, changes }) => (
        <section key={day} aria-label={longDay(dayOf(day))} className="flex flex-col gap-1">
          <h3 className="text-xs text-muted-foreground">{longDay(dayOf(day))}</h3>
          <ul className="flex flex-col border-l border-border">
            {changes.map((change) => {
              const row = byId.get(change.item);
              return (
                <li
                  key={`${String(change.item)}-${change.at}-${change.kind}-${change.text}`}
                  className="flex min-w-0 flex-wrap items-center gap-x-2 py-0.5 pl-3 text-sm"
                >
                  <KindIcon change={change} />
                  <ItemLink id={change.item} onChoose={choose} />
                  <span className="max-w-64 min-w-0 truncate">
                    <ItemLink id={change.item} onChoose={choose}>
                      {row?.title ?? ""}
                    </ItemLink>
                  </span>
                  <span className="min-w-0 text-muted-foreground">
                    <What snapshot={snapshot} change={change} row={row} />
                  </span>
                  {change.by === null || change.by === person.person ? null : (
                    <span className="text-xs text-muted-foreground">
                      by <PersonLink name={change.by} avatar={false} />
                    </span>
                  )}
                  <span className="ml-auto text-xs text-muted-foreground">
                    <RelativeTime value={change.at} />
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

export { PersonFeed };
