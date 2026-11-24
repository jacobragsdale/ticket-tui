/* The list layout: rows in groups, each group headed by its name and count, each row one line of the item's id, title,
 * state, priority, assignee, sprint and code chip. A group shows its first rows and a button for the rest, and every
 * row is laid out only when it is in view, so a long list costs a CPU-drawn desktop only what it shows. */

import { Button } from "@basis/ui";
import { Fragment, useState } from "react";
import type { ReactElement } from "react";

import type { HighlightOutput, RowOutput } from "#api/client.ts";
import { defaultFields, toneOf } from "#board/display.ts";
import type { ShownField } from "#board/display.ts";
import { grouped, leaf } from "#board/rows.ts";
import type { Grouping } from "#board/rows.ts";
import { CodeChip, PriorityBadge, StateBadge } from "#components/chips.tsx";
import { AgeBar, Carried, Quiet } from "#components/signals.tsx";

/** How many rows a group shows before its "Show all". */
const shownFirst = 200;

/** The highlight rules and the ids each matched, which colour a row. */
interface Tones {
  readonly rules: readonly HighlightOutput[];
  readonly highlighted: readonly (readonly number[])[] | undefined;
}

interface ListProps {
  readonly rows: readonly RowOutput[];
  readonly fields?: readonly ShownField[];
  readonly density?: "comfortable" | "compact";
  readonly tones?: Tones;
  readonly grouping: Grouping;
  readonly selected: number | undefined;
  readonly selection: ReadonlySet<number>;
  readonly toggle: (id: number) => void;
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
}

/** The look of a row a highlight rule matched: a bar in the rule's colour at its start. */
const toneLooks = {
  destructive: "w-1 shrink-0 self-stretch rounded-sm bg-destructive",
  info: "w-1 shrink-0 self-stretch rounded-sm bg-info",
  none: "w-1 shrink-0 self-stretch",
  success: "w-1 shrink-0 self-stretch rounded-sm bg-success",
  warning: "w-1 shrink-0 self-stretch rounded-sm bg-warning",
} as const;

/** What each field shows in a row, in a cell of its own width. */
const cells: Readonly<Record<ShownField, (row: RowOutput) => ReactElement>> = {
  area: (row) => (
    <span className="w-24 shrink-0 truncate text-xs text-muted-foreground">{leaf(row.area)}</span>
  ),
  assignee: (row) => (
    <span className="w-32 shrink-0 truncate text-xs text-muted-foreground">
      {row.assignee ?? "Unassigned"}
    </span>
  ),
  code: (row) => (
    <span className="w-24 shrink-0">
      <CodeChip code={row.code} />
    </span>
  ),
  priority: (row) => (
    <span className="w-8 shrink-0">
      <PriorityBadge priority={row.priority} />
    </span>
  ),
  signals: (row) => (
    <span className="flex w-28 shrink-0 gap-2 text-xs">
      <AgeBar row={row} />
      <Carried row={row} />
      <Quiet row={row} />
    </span>
  ),
  sprint: (row) => (
    <span className="w-24 shrink-0 truncate text-xs text-muted-foreground">
      {leaf(row.iteration)}
    </span>
  ),
  state: (row) => (
    <span className="w-24 shrink-0">
      <StateBadge row={row} />
    </span>
  ),
  tags: (row) => (
    <span className="w-32 shrink-0 truncate text-xs text-muted-foreground">
      {row.tags.join(", ")}
    </span>
  ),
};

const lineLooks = {
  chosen: {
    comfortable:
      "flex w-full items-center gap-3 rounded-sm bg-selection px-2 py-1 text-left text-sm",
    compact: "flex w-full items-center gap-3 rounded-sm bg-selection px-2 text-left text-xs",
  },
  plain: {
    comfortable:
      "flex w-full items-center gap-3 rounded-sm px-2 py-1 text-left text-sm hover:bg-muted",
    compact: "flex w-full items-center gap-3 rounded-sm px-2 text-left text-xs hover:bg-muted",
  },
} as const;

interface LineLook {
  readonly fields: readonly ShownField[];
  readonly density: "comfortable" | "compact";
  readonly tone: keyof typeof toneLooks;
}

function Line({
  row,
  chosen,
  picked,
  choose,
  open,
  look,
}: {
  readonly row: RowOutput;
  readonly chosen: boolean;
  readonly picked: boolean;
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
  readonly look: LineLook;
}): ReactElement {
  return (
    <li className="content-auto">
      <button
        type="button"
        aria-pressed={chosen}
        className={lineLooks[chosen ? "chosen" : "plain"][look.density]}
        onClick={() => {
          choose(row.id);
        }}
        onDoubleClick={() => {
          open(row.id);
        }}
      >
        <span className={toneLooks[look.tone]} />
        <span className="w-4 shrink-0 text-xs" aria-label={picked ? "selected" : undefined}>
          {picked ? "●" : ""}
        </span>
        <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">{row.id}</span>
        <span className="min-w-0 flex-1 truncate">{row.title}</span>
        {look.fields.map((field) => (
          <Fragment key={field}>{cells[field](row)}</Fragment>
        ))}
      </button>
    </li>
  );
}

/** A row's look under the list's choices. */
function lookOf(row: RowOutput, list: Pick<ListProps, "fields" | "density" | "tones">): LineLook {
  return {
    density: list.density ?? "comfortable",
    fields: list.fields ?? defaultFields,
    tone: toneOf(row.id, list.tones?.rules ?? [], list.tones?.highlighted) ?? "none",
  };
}

function Group({
  name,
  rows,
  list,
}: {
  readonly name: string;
  readonly rows: readonly RowOutput[];
  readonly list: ListProps;
}): ReactElement {
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, shownFirst);
  return (
    <section aria-label={name === "" ? "Items" : name} className="flex flex-col gap-1">
      {name === "" ? null : (
        <h2 className="flex items-baseline gap-2 pt-2 text-sm font-medium">
          {name} <span className="text-xs text-muted-foreground tabular-nums">{rows.length}</span>
        </h2>
      )}
      <ul className="flex flex-col">
        {shown.map((row) => (
          <Line
            key={row.id}
            row={row}
            chosen={row.id === list.selected}
            picked={list.selection.has(row.id)}
            choose={list.choose}
            open={list.open}
            look={lookOf(row, list)}
          />
        ))}
      </ul>
      {shown.length < rows.length ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            setAll(true);
          }}
        >
          Show all {rows.length}
        </Button>
      ) : null}
    </section>
  );
}

function RowList(props: ListProps): ReactElement {
  const groups = grouped(props.rows, props.grouping);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-auto">
      {props.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing matches.</p>
      ) : null}
      {groups.map((group) => (
        <Group key={group.name} name={group.name} rows={group.rows} list={props} />
      ))}
    </div>
  );
}

/** Rows without groups, as a page's section lists them. */
function RowLines({
  rows,
  selected,
  choose,
  open,
}: {
  readonly rows: readonly RowOutput[];
  readonly selected: number | undefined;
  readonly choose: (id: number) => void;
  readonly open: (id: number) => void;
}): ReactElement {
  return (
    <ul className="flex flex-col">
      {rows.map((row) => (
        <Line
          key={row.id}
          row={row}
          chosen={row.id === selected}
          picked={false}
          choose={choose}
          open={open}
          look={lookOf(row, {})}
        />
      ))}
    </ul>
  );
}

export { RowLines, RowList };
