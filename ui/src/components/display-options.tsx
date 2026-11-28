/* The Items page's display options, the inside of its popover, loaded when it is first opened: the order, the fields
 * a row shows, the density, how long finished work stays on a board, and highlight rules, each a query and a colour
 * for the rows it matches. Every choice is in the address, so a view saves it and a link carries it. */

import { Button, Checkbox, Input, Label, NativeSelect, NativeSelectOption } from "@basis/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import type { HighlightOutput } from "#api/client.ts";
import { columnIds, columnLabels, columnsText } from "#board/columns.ts";
import type { ColumnId } from "#board/columns.ts";
import { sortLabel, sortText, sortTextOf, tones } from "#board/display.ts";
import type { ItemsView } from "#board/search.ts";
import { useGo } from "#components/items/go.ts";
import type { Go } from "#components/items/go.ts";

const daysInWeek = 7;
const fewDays = 3;
/** Days finished work may stay on a board: none, a day, three, a week, two weeks. */
const doneChoices = [0, 1, fewDays, daysInWeek, daysInWeek * 2] as const;

/** The choices of how long finished work stays, with the address's own when it is none of them, as a saved view's 5. */
function doneOptions(done: number): readonly { readonly label: string; readonly value: string }[] {
  const days = doneChoices.some((choice) => choice === done)
    ? doneChoices
    : [...doneChoices, done].toSorted((left, right) => left - right);
  return days.map((count) => ({
    label: count === 0 ? "No time" : `${String(count)} day${count === 1 ? "" : "s"}`,
    value: String(count),
  }));
}

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly onChange: (value: string) => void;
}): ReactElement {
  const id = `display-${label.toLowerCase().replaceAll(" ", "-")}`;
  return (
    <div className="flex items-center justify-between gap-3">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        size="sm"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {options.map((option) => (
          <NativeSelectOption key={option.value} value={option.value}>
            {option.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}

/** The columns a list shows; the title always is. */
const choosable = columnIds.filter((id) => id !== "title");

function Fields({ view, go }: { readonly view: ItemsView; readonly go: Go }): ReactElement {
  const toggle = (field: ColumnId, on: boolean): void => {
    const next = choosable.filter((choice) =>
      choice === field ? on : view.columns.includes(choice),
    );
    go({ fields: columnsText(next) });
  };
  return (
    <fieldset className="grid grid-cols-2 gap-1">
      <legend className="pb-1 text-xs text-muted-foreground">Columns</legend>
      {choosable.map((field) => (
        <span key={field} className="flex items-center gap-2 text-sm">
          <Checkbox
            id={`field-${field}`}
            checked={view.columns.includes(field)}
            onCheckedChange={(checked) => {
              toggle(field, checked);
            }}
          />
          <Label htmlFor={`field-${field}`}>{columnLabels[field]}</Label>
        </span>
      ))}
    </fieldset>
  );
}

/** The orders the Order choice offers by name, each the field's own direction, as the TUI names them. */
const orderChoices = [
  { label: "Changed, newest first", value: "changed" },
  { label: "Priority", value: "priority" },
  { label: "Age, oldest first", value: "age" },
  { label: "Quiet, longest first", value: "quiet" },
  { label: "ID", value: "id" },
  { label: "Title", value: "title" },
  { label: "Created, newest first", value: "created" },
] as const;

/** The Order choice's options: the default, the named orders, and the sort the page has when it is none of them. */
function orderOptions(
  current: string,
  view: ItemsView,
): readonly { readonly value: string; readonly label: string }[] {
  const named = orderChoices.some((choice) => choice.value === current) || current === "";
  return [
    { label: "Default: ranked, else newest change", value: "" },
    ...orderChoices,
    ...(named || view.sort === undefined ? [] : [{ label: sortLabel(view.sort), value: current }]),
  ];
}

function Highlights({ view, go }: { readonly view: ItemsView; readonly go: Go }): ReactElement {
  const [query, setQuery] = useState("quiet:>3");
  const [tone, setTone] = useState<HighlightOutput["tone"]>("warning");
  const write = (rules: readonly HighlightOutput[]): void => {
    go({ hl: rules.length === 0 ? undefined : JSON.stringify(rules) });
  };
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs text-muted-foreground">Highlight rows a query matches</span>
      {view.highlights.map((rule, index) => (
        <span key={`${rule.query}-${String(index)}`} className="flex items-center gap-2 text-sm">
          <span className="flex-1 truncate font-mono text-xs">{rule.query}</span>
          <span className="text-xs">{rule.tone}</span>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              write(view.highlights.filter((_kept, at) => at !== index));
            }}
          >
            Remove
          </Button>
        </span>
      ))}
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (query.trim() !== "") {
            write([...view.highlights, { query: query.trim(), tone }]);
          }
        }}
      >
        <Input
          aria-label="Highlight query"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
        />
        <NativeSelect
          aria-label="Colour"
          size="sm"
          value={tone}
          onChange={(event) => {
            setTone(tones.find((entry) => entry === event.target.value) ?? "warning");
          }}
        >
          {tones.map((entry) => (
            <NativeSelectOption key={entry} value={entry}>
              {entry}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <Button type="submit" size="sm" variant="outline">
          Add
        </Button>
      </form>
    </div>
  );
}

function DisplayPanel({ view }: { readonly view: ItemsView }): ReactElement {
  const go = useGo();
  return (
    <div className="flex flex-col gap-3">
      <Choice
        label="Order"
        value={view.sort === undefined ? "" : sortText(view.sort)}
        options={orderOptions(view.sort === undefined ? "" : sortText(view.sort), view)}
        onChange={(value) => {
          go({ order: sortTextOf(value) });
        }}
      />
      <Choice
        label="Density"
        value={view.density}
        options={[
          { label: "Comfortable", value: "comfortable" },
          { label: "Compact", value: "compact" },
        ]}
        onChange={(value) => {
          go({ density: value === "compact" ? "compact" : undefined });
        }}
      />
      <Choice
        label="Done stays on a board for"
        value={String(view.done)}
        options={doneOptions(view.done)}
        onChange={(value) => {
          go({ done: Number(value) });
        }}
      />
      <Fields view={view} go={go} />
      <Highlights view={view} go={go} />
    </div>
  );
}

export { DisplayPanel };
