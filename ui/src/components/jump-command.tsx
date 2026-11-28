/* The jump dialog's content: the search box over the groups of what it finds. It loads the first time the dialog
 * opens, with the search, so the shell's first load carries neither. */

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@basis/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactElement } from "react";

import { setJumpOpen } from "#board/jump-open.ts";
import { useJumpResults } from "#board/jump-results.ts";
import { searchOf } from "#board/views.ts";
import { ItemRow, PersonRow, SprintRow, ViewRow } from "#components/jump-rows.tsx";

/** Closes the dialog, then goes where `go` leads. */
function leave(go: () => Promise<void>): void {
  setJumpOpen(false);
  go().catch(reportError);
}

function JumpList({ query }: { readonly query: string }): ReactElement {
  const navigate = useNavigate();
  const { empty, items, people, sprints, views, pages, doing, wipLimit } = useJumpResults(query);
  return (
    <CommandList>
      <CommandEmpty>Nothing matches “{query}”.</CommandEmpty>
      {items.length > 0 ? (
        <CommandGroup heading={empty ? "Recent" : "Work items"}>
          {items.map((row) => (
            <CommandItem
              key={row.id}
              value={`item ${String(row.id)}`}
              onSelect={() => {
                leave(async () => navigate({ params: { id: String(row.id) }, to: "/items/$id" }));
              }}
            >
              <ItemRow row={row} />
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
      {people.length > 0 ? (
        <CommandGroup heading="People">
          {people.map((name) => (
            <CommandItem
              key={name}
              value={`person ${name}`}
              onSelect={() => {
                leave(async () => navigate({ params: { name }, to: "/people/$name" }));
              }}
            >
              <PersonRow name={name} doing={doing.get(name) ?? 0} limit={wipLimit} />
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
      {sprints.length > 0 ? (
        <CommandGroup heading="Sprints">
          {sprints.map((sprint) => (
            <CommandItem
              key={sprint.path}
              value={`sprint ${sprint.path}`}
              onSelect={() => {
                leave(async () => navigate({ search: { path: sprint.path }, to: "/sprint" }));
              }}
            >
              <SprintRow sprint={sprint} />
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
      {views.length > 0 ? (
        <CommandGroup heading="Views">
          {views.map((view) => (
            <CommandItem
              key={`${view.saved === undefined ? "built-in" : "saved"} ${view.name}`}
              value={`view ${view.saved === undefined ? "built-in" : "saved"} ${view.name}`}
              onSelect={() => {
                leave(async () =>
                  navigate({
                    search: view.saved === undefined ? { query: view.query } : searchOf(view.saved),
                    to: "/items",
                  }),
                );
              }}
            >
              <ViewRow name={view.name} query={view.query} />
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
      {pages.length > 0 ? (
        <CommandGroup heading="Pages">
          {pages.map((page) => (
            <CommandItem
              key={page.id}
              value={`page ${page.title}`}
              onSelect={() => {
                leave(async () => navigate({ href: page.to }));
              }}
            >
              {page.icon === undefined ? null : <page.icon />}
              {page.title}
            </CommandItem>
          ))}
        </CommandGroup>
      ) : null}
    </CommandList>
  );
}

function JumpCommand(): ReactElement {
  const [query, setQuery] = useState("");
  return (
    <div className="contents proportional-nums">
      <Command label="Search or jump to" shouldFilter={false}>
        <CommandInput
          placeholder="Work items, people, sprints, views, pages"
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
        <JumpList query={query} />
      </Command>
    </div>
  );
}

export { JumpCommand };
