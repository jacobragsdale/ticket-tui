/* The Items page's list: the row table with its sort, columns and grouping kept in the page's address, so a click on
 * a header is a link like any other view, and Back undoes it. */

import { useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { RowOutput } from "#api/client.ts";
import { columnsText } from "#board/columns.ts";
import { sortText } from "#board/display.ts";
import type { ItemsView } from "#board/search.ts";
import { RowTable } from "#components/row-table.tsx";
import type { Tones } from "#components/row-table.tsx";

function ItemsTable({
  view,
  rows,
  tones,
  selection,
  toggle,
  choose,
  open,
}: {
  readonly view: ItemsView;
  /** The rows in the view's sort, as the page has ordered them. */
  readonly rows: readonly RowOutput[];
  readonly tones: Tones;
  readonly selection: ReadonlySet<number>;
  readonly toggle: (id: number) => void;
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
}): ReactElement {
  const navigate = useNavigate({ from: "/items" });
  return (
    <RowTable
      label="Work items"
      fill
      rows={rows}
      grouping={view.group}
      onGroupingChange={(group) => {
        navigate({ search: (before) => ({ ...before, group }) }).catch(reportError);
      }}
      sort={view.sort}
      onSortChange={(sort) => {
        navigate({
          search: (before) => ({
            ...before,
            order: sort === undefined ? undefined : sortText(sort),
          }),
        }).catch(reportError);
      }}
      columns={view.columns}
      onColumnsChange={(columns) => {
        navigate({ search: (before) => ({ ...before, fields: columnsText(columns) }) }).catch(
          reportError,
        );
      }}
      density={view.density}
      tones={tones}
      selected={view.sel}
      selection={selection}
      onToggle={toggle}
      onChoose={choose}
      onOpen={open}
    />
  );
}

export { ItemsTable };
