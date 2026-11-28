/* The row table's columns: how wide each is, whether it holds figures, and what a row shows in it, with the cell, the
 * title cell and the header cell that carry those widths. A column holding links sits above the row's stretched title
 * button, so a click on a link follows it rather than choosing the row. */

import { Num } from "@basis/ui";
import type { ReactElement, ReactNode } from "react";

import type { RowOutput } from "#api/client.ts";
import type { ColumnId } from "#board/columns.ts";
import { CodeChip, PriorityChip, StateChip, TypeIcon } from "#components/chips.tsx";
import { FilterLink, ItemLink, PersonLink, RelativeTime, SprintLink } from "#components/links.tsx";
import { AgeMeter, Carried, ChildrenProgress, Quiet } from "#components/signals.tsx";

/** What a cell needs beyond its row: what choosing an item does, for a parent's link, and whether names show their
 * initials. */
interface CellContext {
  readonly handleChoose: (id: number) => void;
  readonly avatars: boolean;
}

/** One column: its cell's classes, whether it holds figures, and what a row shows in it. */
interface Column {
  readonly className: string;
  readonly numeric?: boolean;
  readonly cell: (row: RowOutput, context: CellContext) => ReactNode;
}

function Tags({ tags }: { readonly tags: readonly string[] }): ReactElement {
  return (
    <>
      {tags.map((tag, index) => (
        <span key={tag} className="shrink-0 pr-1">
          <FilterLink field="tag" value={tag} />
          {index < tags.length - 1 ? "," : ""}
        </span>
      ))}
    </>
  );
}

const columns: Readonly<Record<ColumnId, Column>> = {
  age: {
    cell: (row) => <AgeMeter row={row} />,
    className: "flex w-20 min-w-0 shrink-0 items-center",
  },
  area: {
    cell: (row) => <FilterLink field="area" value={row.area} />,
    className: "relative z-raised flex w-28 min-w-0 shrink-0 items-center",
  },
  assignee: {
    cell: (row, context) => <PersonLink name={row.assignee} avatar={context.avatars} />,
    className: "relative z-raised flex w-40 min-w-0 shrink-0 items-center",
  },
  carried: {
    cell: (row) => <Carried row={row} />,
    className: "flex w-16 min-w-0 shrink-0 items-center justify-end",
    numeric: true,
  },
  changed: {
    cell: (row) => <RelativeTime value={row.changedAt} />,
    className: "flex w-20 min-w-0 shrink-0 items-center justify-end text-muted-foreground",
    numeric: true,
  },
  children: {
    cell: (row) => <ChildrenProgress done={row.childrenDone} total={row.childrenTotal} />,
    className: "flex w-24 min-w-0 shrink-0 items-center",
  },
  code: {
    cell: (row) => <CodeChip code={row.code} />,
    className: "flex w-28 min-w-0 shrink-0 items-center",
  },
  created: {
    cell: (row) => <RelativeTime value={row.createdAt} />,
    className: "flex w-20 min-w-0 shrink-0 items-center justify-end text-muted-foreground",
    numeric: true,
  },
  id: {
    cell: (row) => <span className="text-muted-foreground tabular-nums">{row.id}</span>,
    className: "flex w-16 min-w-0 shrink-0 items-center",
  },
  parent: {
    cell: (row, context) =>
      row.parent === null ? null : <ItemLink id={row.parent} onChoose={context.handleChoose} />,
    className: "relative z-raised flex w-16 min-w-0 shrink-0 items-center",
  },
  priority: {
    cell: (row) => <PriorityChip priority={row.priority} />,
    className: "flex w-16 min-w-0 shrink-0 items-center",
  },
  quiet: {
    cell: (row) => <Quiet row={row} />,
    className: "flex w-16 min-w-0 shrink-0 items-center justify-end",
    numeric: true,
  },
  remaining: {
    cell: (row) => (row.remaining === null ? null : <Num value={row.remaining} decimals={1} />),
    className: "flex w-24 min-w-0 shrink-0 items-center justify-end",
    numeric: true,
  },
  sprint: {
    cell: (row) => <SprintLink path={row.iteration} />,
    className: "relative z-raised flex w-24 min-w-0 shrink-0 items-center",
  },
  state: {
    cell: (row) => <StateChip state={row.state} category={row.category} />,
    className: "flex w-28 min-w-0 shrink-0 items-center",
  },
  tags: {
    cell: (row) => <Tags tags={row.tags} />,
    className: "relative z-raised flex w-32 min-w-0 shrink-0 items-center overflow-hidden",
  },
  title: { cell: () => null, className: "flex min-w-48 flex-1 items-center" },
  type: {
    cell: (row) => <TypeIcon type={row.type} label />,
    className: "flex w-24 min-w-0 shrink-0 items-center",
  },
};

/** A row's cell in one column. */
function Cell({
  id,
  row,
  context,
}: {
  readonly id: ColumnId;
  readonly row: RowOutput;
  readonly context: CellContext;
}): ReactElement {
  return <td className={columns[id].className}>{columns[id].cell(row, context)}</td>;
}

/** The look of a row a highlight rule matched: a bar in the rule's colour at the row's start. */
const toneLooks = {
  destructive: "absolute inset-y-0.5 left-0 w-1 rounded-sm bg-destructive",
  info: "absolute inset-y-0.5 left-0 w-1 rounded-sm bg-info",
  success: "absolute inset-y-0.5 left-0 w-1 rounded-sm bg-success",
  warning: "absolute inset-y-0.5 left-0 w-1 rounded-sm bg-warning",
} as const;

/** A row's title: a button stretched over the whole row, which a click or Space chooses and a double click or Enter
 * opens, with the row's highlight bar, when a rule matched it, at the row's start. */
function TitleCell({
  row,
  chosen,
  tone,
  onChoose: handleChoose,
  onOpen: handleOpen,
}: {
  readonly row: RowOutput;
  readonly chosen: boolean;
  readonly tone: keyof typeof toneLooks | undefined;
  readonly onChoose: (id: number) => void;
  readonly onOpen: (id: number) => void;
}): ReactElement {
  return (
    <td className={columns.title.className}>
      {tone === undefined ? null : <span aria-hidden className={toneLooks[tone]} />}
      <button
        type="button"
        aria-current={chosen ? "true" : undefined}
        className="min-w-0 truncate rounded-sm text-left after:absolute after:inset-0"
        onClick={() => {
          handleChoose(row.id);
        }}
        onDoubleClick={() => {
          handleOpen(row.id);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            handleOpen(row.id);
          }
        }}
      >
        {row.title}
      </button>
    </td>
  );
}

/** A column's header cell: its width and alignment, holding the header's sort button and, over its far end (its near
 * end for figures), its menu, shown while the pointer is on the header or the menu has focus. */
function HeadCell({
  id,
  sort,
  button,
  menu,
}: {
  readonly id: ColumnId;
  readonly sort: "ascending" | "descending" | undefined;
  readonly button: ReactNode;
  readonly menu: ReactNode;
}): ReactElement {
  const numeric = columns[id].numeric === true;
  return (
    <th scope="col" aria-sort={sort} className={columns[id].className}>
      <span
        className={
          numeric
            ? "group/head relative flex w-full min-w-0 items-center justify-end text-xs font-medium text-muted-foreground"
            : "group/head relative flex w-full min-w-0 items-center text-xs font-medium text-muted-foreground"
        }
      >
        {button}
        <span
          className={
            numeric
              ? "absolute left-0 bg-background opacity-0 group-hover/head:opacity-100 focus-within:opacity-100"
              : "absolute right-0 bg-background opacity-0 group-hover/head:opacity-100 focus-within:opacity-100"
          }
        >
          {menu}
        </span>
      </span>
    </th>
  );
}

export { Cell, HeadCell, TitleCell, type CellContext };
