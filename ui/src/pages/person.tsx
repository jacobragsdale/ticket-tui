/* A person's page, reached from a name on Team or Sprint: one developer on one page for the stand-up and the 1:1 —
 * the work they hold, their entries on the Attention list, what changed on their work since the start of the working
 * day before, and their week of hours. */

import { Badge, Page } from "@basis/ui";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";

import type { HoursOutput, PersonOutput, RowOutput } from "#api/client.ts";
import { ownColumns } from "#board/columns.ts";
import { dayLabel, useHours } from "#board/hours.ts";
import { changeText, usePerson } from "#board/inbox.ts";
import { useBoard } from "#board/store.ts";
import { ItemLink } from "#components/links.tsx";
import { RowTable } from "#components/row-table.tsx";

const route = getRouteApi("/people/$name");

function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <section className="flex flex-col gap-1">
      <h2 className="text-xs font-medium text-muted-foreground uppercase">{title}</h2>
      {children}
    </section>
  );
}

function Changes({
  person,
  byId,
}: {
  readonly person: PersonOutput;
  readonly byId: ReadonlyMap<number, RowOutput>;
}): ReactElement {
  if (person.changes.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing changed on their work.</p>;
  }
  return (
    <ul className="flex flex-col text-sm">
      {person.changes.toReversed().map((change) => (
        <li key={`${String(change.item)}-${change.at}-${change.kind}`} className="flex gap-2">
          <span className="w-14 shrink-0">
            <ItemLink id={change.item} />
          </span>
          <span className="w-56 truncate">{byId.get(change.item)?.title ?? ""}</span>
          <span className="text-muted-foreground">{changeText(change)}</span>
        </li>
      ))}
    </ul>
  );
}

function Week({ hours }: { readonly hours: HoursOutput | undefined }): ReactElement {
  const days = hours?.people[0]?.days ?? [];
  if (hours?.configured !== true) {
    return <p className="text-sm text-muted-foreground">No time system is set up.</p>;
  }
  return (
    <div className="flex gap-3 text-sm">
      {days.map((day) => (
        <span key={day.date} className="flex flex-col">
          <span className="text-muted-foreground">{dayLabel(day.date)}</span>
          <span
            className={
              day.logged < day.required && day.date < hours.today
                ? "text-warning tabular-nums"
                : "tabular-nums"
            }
          >
            {day.logged}/{day.required}
          </span>
        </span>
      ))}
    </div>
  );
}

function PersonPage(): ReactElement {
  const { name } = route.useParams();
  const board = useBoard();
  const navigate = useNavigate();
  const seq = board.snapshot?.seq;
  const person = usePerson(name, seq);
  const hours = useHours(name, "week", seq);
  const rows = (person?.items ?? []).flatMap((id) => board.byId.get(id) ?? []);
  const open = (id: number): void => {
    navigate({ params: { id: String(id) }, to: "/items/$id" }).catch(reportError);
  };
  return (
    <Page title={name} layout="fill">
      <div className="flex flex-col gap-4 overflow-auto">
        <Section title="Their work">
          <RowTable
            label="Their work"
            rows={rows}
            columns={ownColumns}
            onChoose={open}
            onOpen={open}
            empty="Nothing open is assigned to them."
          />
        </Section>
        <Section title="Attention">
          <div className="flex flex-wrap gap-1">
            {(person?.attention ?? []).map((entry) => (
              <Badge
                key={`${entry.subject}-${entry.reason}`}
                variant={entry.status === "open" ? "warning" : "outline"}
              >
                {entry.item === null ? "" : `${String(entry.item)} `}
                {entry.label}
              </Badge>
            ))}
          </div>
        </Section>
        <Section title="Since yesterday">
          {person === undefined ? null : <Changes person={person} byId={board.byId} />}
        </Section>
        <Section title="This week's hours">
          <Week hours={hours} />
        </Section>
      </div>
    </Page>
  );
}

export { PersonPage };
