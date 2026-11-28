/* The table every page lists work items in: a sticky header naming each column, where a click sorts (ascending, then
 * descending, then back to the page's order) and a menu sorts, groups by the column or hides it; a column picker at
 * the header's end; collapsible groups, each headed by its name as a link of its kind, its count, its remaining hours
 * and a bar of its rows by workflow column; and a row per item, which a click or Space chooses (the page's peek
 * panel), a double click or Enter opens, and whose person, sprint, area, tags and parent are links of their own.
 *
 * A row is a plain element holding a title button stretched over it, so no control sits inside another. Each group
 * shows its first rows and a button for the rest, and a row is laid out only when it is in view, so a long list costs a
 * CPU-drawn desktop only what it shows. The sort, the columns and the grouping are each the page's, kept in its
 * address, when it passes the value and its `on…Change`; otherwise the table keeps them itself. */

import { Button } from "@basis/ui";
import { useEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";

import type { HighlightOutput, RowOutput } from "#api/client.ts";
import { defaultColumns, shownColumns } from "#board/columns.ts";
import type { ColumnId } from "#board/columns.ts";
import { sortRows, toneOf } from "#board/display.ts";
import type { Sort } from "#board/display.ts";
import { grouped } from "#board/rows.ts";
import type { Grouping } from "#board/rows.ts";
import { GroupHeader, GroupName } from "#components/row-table-group.tsx";
import type { ShownGroup } from "#components/row-table-group.tsx";
import { HeaderRow } from "#components/row-table-head.tsx";
import type { TableState } from "#components/row-table-head.tsx";
import { Row } from "#components/row-table-row.tsx";
import type { RowLook } from "#components/row-table-row.tsx";

/** How many rows a group shows before its "Show all". */
const shownFirst = 200;

/** The highlight rules and the ids each matched, which colour a row's start. */
interface Tones {
  readonly rules: readonly HighlightOutput[];
  readonly highlighted: readonly (readonly number[])[] | undefined;
}

/** A group a page made itself, such as Today's sections: its key, its heading and an optional note beside it. */
interface RowGroup {
  readonly key: string;
  /** The heading in words, for the fold button's name, when `title` is more than words. */
  readonly name?: string;
  readonly title: ReactNode;
  readonly note?: ReactNode;
  readonly rows: readonly RowOutput[];
  /** Whether the group starts folded, as Today's Backlog does; open unless set. */
  readonly collapsed?: boolean | undefined;
}

interface RowTableProps {
  /** The table's name for a screen reader, such as "Work items". */
  readonly label: string;
  /** The rows, in the page's order, which `grouping` groups; or `groups`, the page's own, instead. */
  readonly rows?: readonly RowOutput[];
  readonly groups?: readonly RowGroup[];
  /** The field rows are grouped by; with `onGroupingChange` the page keeps it, else the table does from this start. */
  readonly grouping?: Grouping;
  readonly onGroupingChange?: (grouping: Grouping) => void;
  /** The sort; with `onSortChange` the page keeps it and passes the rows already in its order (`sortRows`), else the
   * table keeps it from this start and sorts them. `undefined` is the rows' own order. */
  readonly sort?: Sort | undefined;
  readonly onSortChange?: (sort: Sort | undefined) => void;
  /** The columns shown; with `onColumnsChange` the page keeps them, else the table does from this start. */
  readonly columns?: readonly ColumnId[];
  readonly onColumnsChange?: (columns: readonly ColumnId[]) => void;
  readonly density?: "comfortable" | "compact";
  readonly tones?: Tones;
  /** The chosen row, drawn as chosen and kept in view. */
  readonly selected?: number | undefined;
  /** The rows ticked for an action on many; with `onToggle`, each row has a checkbox. */
  readonly selection?: ReadonlySet<number>;
  readonly onToggle?: (id: number) => void;
  /** A click or Space on a row. */
  readonly onChoose: (id: number) => void;
  /** A double click or Enter on a row. */
  readonly onOpen: (id: number) => void;
  /** What an empty table says; "Nothing matches." unless set. */
  readonly empty?: ReactNode;
  /** Whether the table fills its parent's height and scrolls inside it, its header sticking; otherwise it is as tall
   * as its rows and scrolls only sideways. */
  readonly fill?: boolean;
}

function useTableState(props: RowTableProps): TableState {
  const [ownSort, setOwnSort] = useState(props.sort);
  const [ownColumns, setOwnColumns] = useState(props.columns ?? defaultColumns);
  const [ownGrouping, setOwnGrouping] = useState<Grouping>(props.grouping ?? "none");
  return {
    grouping: props.onGroupingChange === undefined ? ownGrouping : (props.grouping ?? "none"),
    setGrouping:
      props.groups === undefined ? (props.onGroupingChange ?? setOwnGrouping) : undefined,
    setShown: props.onColumnsChange ?? setOwnColumns,
    setSort: props.onSortChange ?? setOwnSort,
    shown: props.onColumnsChange === undefined ? ownColumns : (props.columns ?? defaultColumns),
    sort: props.onSortChange === undefined ? ownSort : props.sort,
  };
}

/** Whether a group shows all its rows and whether it is open: a choice that moves into it (a key, Next in the panel,
 * an address) opens it and shows the row. */
function useGroupFolds(
  group: ShownGroup,
  selected: number | undefined,
): {
  readonly all: boolean;
  readonly setAll: (all: boolean) => void;
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
} {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(group.collapsed !== true);
  // Nothing seen at first, so an address that names a row in a folded group opens it too.
  const [seen, setSeen] = useState<number | undefined>();
  if (seen !== selected) {
    setSeen(selected);
    const at = group.rows.findIndex((row) => row.id === selected);
    if (at !== -1) {
      setOpen(true);
      setAll(all || at >= shownFirst);
    }
  }
  return { all, open, setAll, setOpen };
}

function Group({
  group,
  look,
  props,
  span,
}: {
  readonly group: ShownGroup;
  readonly look: RowLook;
  readonly props: RowTableProps;
  readonly span: number;
}): ReactElement {
  const { all, setAll, open, setOpen } = useGroupFolds(group, props.selected);
  const shown = all ? group.rows : group.rows.slice(0, shownFirst);
  return (
    <tbody className="flex flex-col">
      {group.title === null ? null : (
        <GroupHeader
          group={group}
          open={open}
          span={span}
          toggle={() => {
            setOpen(!open);
          }}
        />
      )}
      {open
        ? shown.map((row) => (
            <Row
              key={row.id}
              row={row}
              chosen={row.id === props.selected}
              ticked={props.selection?.has(row.id) === true}
              tone={toneOf(row.id, props.tones?.rules ?? [], props.tones?.highlighted)}
              look={look}
              onToggle={props.onToggle}
              onChoose={props.onChoose}
              onOpen={props.onOpen}
            />
          ))
        : null}
      {open && shown.length < group.rows.length ? (
        <tr className="flex w-full">
          <td colSpan={span}>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setAll(true);
              }}
            >
              Show all {group.rows.length}
            </Button>
          </td>
        </tr>
      ) : null}
    </tbody>
  );
}

/** The groups the table shows: the page's own, each sorted when the table keeps the sort, or the rows grouped by the
 * field chosen, headed by links. One group without a heading when nothing groups them. */
function groupsOf(props: RowTableProps, state: TableState): readonly ShownGroup[] {
  const ownSort = props.onSortChange === undefined ? state.sort : undefined;
  const sortOwn = (rows: readonly RowOutput[]): readonly RowOutput[] =>
    ownSort === undefined ? rows : sortRows(rows, ownSort);
  if (props.groups !== undefined) {
    return props.groups.map((group) => ({
      collapsed: group.collapsed,
      key: group.key,
      name: group.name ?? (typeof group.title === "string" ? group.title : undefined),
      note: group.note,
      rows: sortOwn(group.rows),
      title: group.title,
    }));
  }
  const rows = sortOwn(props.rows ?? []);
  if (state.grouping === "none") {
    return [{ key: "", note: null, rows, title: null }];
  }
  return grouped(rows, state.grouping).flatMap((group) => {
    const [sample] = group.rows;
    return sample === undefined
      ? []
      : [
          {
            key: group.name,
            name: group.label,
            note: null,
            rows: group.rows,
            title: <GroupName grouping={state.grouping} name={group.label} sample={sample} />,
          },
        ];
  });
}

/** Keeps the chosen row in view as the keyboard moves the choice, and brings it into view once its row is drawn, as
 * when the address names it before the rows have come; never again for the same choice, so the list does not scroll
 * back under the pointer as the board refreshes. */
function useChosenInView(
  selected: number | undefined,
  present: boolean,
): RefObject<HTMLDivElement | null> {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected !== undefined && present) {
      box.current
        ?.querySelector(`[data-row="${String(selected)}"]`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [selected, present]);
  return box;
}

function RowTable(props: RowTableProps): ReactElement {
  const state = useTableState(props);
  const groups = groupsOf(props, state);
  const box = useChosenInView(
    props.selected,
    groups.some((group) => group.rows.some((row) => row.id === props.selected)),
  );
  const ticks = props.onToggle !== undefined;
  const look: RowLook = {
    anyTicked: (props.selection?.size ?? 0) > 0,
    columns: shownColumns(state.shown),
    density: props.density ?? "comfortable",
    ticks,
  };
  const span = look.columns.length + Number(ticks);
  return (
    <div
      ref={box}
      className={
        props.fill === true ? "min-h-0 min-w-0 flex-1 overflow-auto" : "min-w-0 overflow-x-auto"
      }
    >
      <table aria-label={props.label} className="flex w-full min-w-fit flex-col">
        <HeaderRow state={state} ticks={ticks} />
        {groups.every((group) => group.rows.length === 0) ? (
          <tbody className="flex flex-col">
            <tr className="flex px-3 py-2">
              <td colSpan={span} className="text-sm text-muted-foreground">
                {props.empty ?? "Nothing matches."}
              </td>
            </tr>
          </tbody>
        ) : null}
        {groups.map((group) => (
          <Group key={group.key} group={group} look={look} props={props} span={span} />
        ))}
      </table>
    </div>
  );
}

export { RowTable, type RowGroup, type RowTableProps, type Tones };
