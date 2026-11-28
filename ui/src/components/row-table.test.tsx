/* The row table on its own, under a router of one route: a header click sorts the rows it keeps (ascending, then
 * descending, then back to their own order), a row's title chooses it and Enter opens it, a person is a link to their
 * page, and nothing it draws fails axe. */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { expectAccessible, render, screen, userEvent, within } from "@basis/ui/testing";
import { expect, test, vi } from "vite-plus/test";

import { rowOf } from "#board/row-sample.ts";
import { RowTable } from "#components/row-table.tsx";

const rows = [
  rowOf({ assignee: "Avery Chen", id: 2, title: "Bravo" }),
  rowOf({ assignee: null, id: 1, title: "Charlie" }),
  rowOf({ assignee: "Blake Okoro", id: 3, title: "Alpha" }),
];

function renderTable(handlers: {
  readonly onChoose: (id: number) => void;
  readonly onOpen: (id: number) => void;
}): void {
  const root = createRootRoute({
    component: () => (
      <main>
        <h1>Items</h1>
        <RowTable label="Work items" rows={rows} {...handlers} />
      </main>
    ),
  });
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/"] }),
    routeTree: root,
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

function titles(): readonly string[] {
  const table = screen.getByRole("table", { name: "Work items" });
  // The body's buttons, past the header's row group: each row's title.
  return within(table)
    .getAllByRole("rowgroup")
    .slice(1)
    .flatMap((group) => within(group).getAllByRole("button"))
    .map((button) => button.textContent);
}

test("a header click sorts ascending, then descending, then back to the rows' own order", async () => {
  renderTable({ onChoose: vi.fn<(id: number) => void>(), onOpen: vi.fn<(id: number) => void>() });
  await screen.findByRole("table", { name: "Work items" });
  expect(titles()).toEqual(["Bravo", "Charlie", "Alpha"]);
  const header = screen.getByRole("button", { name: "Title, sort" });
  await userEvent.click(header);
  expect(titles()).toEqual(["Alpha", "Bravo", "Charlie"]);
  await userEvent.click(header);
  expect(titles()).toEqual(["Charlie", "Bravo", "Alpha"]);
  await userEvent.click(header);
  expect(titles()).toEqual(["Bravo", "Charlie", "Alpha"]);
});

test("a title chooses its row and Enter opens it", async () => {
  const onChoose = vi.fn<(id: number) => void>();
  const onOpen = vi.fn<(id: number) => void>();
  renderTable({ onChoose, onOpen });
  const title = await screen.findByRole("button", { name: "Bravo" });
  await userEvent.click(title);
  expect(onChoose).toHaveBeenCalledWith(2);
  title.focus();
  await userEvent.keyboard("{Enter}");
  expect(onOpen).toHaveBeenCalledWith(2);
});

test("a person links to their page, nobody to unassigned work, and the table passes axe", async () => {
  renderTable({ onChoose: vi.fn<(id: number) => void>(), onOpen: vi.fn<(id: number) => void>() });
  await screen.findByRole("table", { name: "Work items" });
  expect(screen.getByRole("link", { name: "Avery Chen" }).getAttribute("href")).toBe(
    "/people/Avery%20Chen",
  );
  expect(screen.getByRole("link", { name: "Unassigned" }).getAttribute("href")).toContain(
    "assignee",
  );
  await expectAccessible();
});
