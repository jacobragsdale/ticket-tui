/* A person's page's "Needs a conversation": their open entries on the Attention list, each with its reasons, Ack and
 * Snooze, as Attention shows them, then the snoozed and acknowledged ones folded away; and the page a name the mirror
 * does not know shows instead. */

import {
  ButtonLink,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Page,
} from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { AttentionEntryOutput, RowOutput } from "#api/client.ts";
import { linesOf } from "#board/attention.ts";
import { AttentionRow, Folded } from "#components/attention-parts.tsx";

function NotFound({ name }: { readonly name: string }): ReactElement {
  return (
    <Page title={name} breadcrumb={name}>
      <Empty>
        <EmptyHeader>
          <EmptyTitle>No one called {name}</EmptyTitle>
          <EmptyDescription>
            Nobody on the team or assigned any work in the mirror has this name. The link may be
            old, or the name spelt differently.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <ButtonLink variant="outline" render={<Link to="/team" />}>
            Back to Team
          </ButtonLink>
        </EmptyContent>
      </Empty>
    </Page>
  );
}

function Conversation({
  entries,
  byId,
  selected,
  choose,
}: {
  readonly entries: readonly AttentionEntryOutput[];
  readonly byId: ReadonlyMap<number, RowOutput>;
  /** The item in the page's panel, whose line shows as chosen. */
  readonly selected: number | undefined;
  readonly choose: (id: number) => void;
}): ReactElement {
  const open = entries.filter((entry) => entry.status === "open");
  const pick = (line: { readonly entries: readonly AttentionEntryOutput[] }): void => {
    const item = line.entries[0]?.item;
    if (item !== undefined && item !== null) {
      choose(item);
    }
  };
  return (
    <div className="flex flex-col gap-1">
      {open.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing on the Attention list.</p>
      ) : (
        // A line's reasons do not wrap, so a narrow screen scrolls the list sideways rather than cut them off.
        <div className="overflow-x-auto">
          <ul className="flex min-w-2xl flex-col">
            {linesOf(open).map((line) => {
              const item = line.entries[0]?.item;
              return (
                <AttentionRow
                  key={line.key}
                  line={line}
                  row={item === undefined || item === null ? undefined : byId.get(item)}
                  chosen={item !== null && item !== undefined && item === selected}
                  choose={pick}
                />
              );
            })}
          </ul>
        </div>
      )}
      <Folded
        title="Snoozed"
        entries={entries.filter((entry) => entry.status === "snoozed")}
        byId={byId}
        choose={pick}
      />
      <Folded
        title="Acknowledged"
        entries={entries.filter((entry) => entry.status === "acked")}
        byId={byId}
        choose={pick}
      />
    </div>
  );
}

export { Conversation, NotFound };
