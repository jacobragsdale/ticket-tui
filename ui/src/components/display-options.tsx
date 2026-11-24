/* The Items page's display options, in a popover: the order, the fields a row shows, the density, how long finished
 * work stays on a board, and highlight rules, each a query and a colour for the rows it matches. Every choice is in
 * the address, so a view saves it and a link carries it. */

import {
  Button,
  Checkbox,
  Input,
  Label,
  NativeSelect,
  NativeSelectOption,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SettingsIcon,
} from "@basis/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactElement } from "react";

import type { HighlightOutput } from "#api/client.ts";
import { fieldChoices, orderLabels, orderOf, orders, tones } from "#board/display.ts";
import type { ShownField } from "#board/display.ts";
import type { ItemsView } from "#board/search.ts";

const daysInWeek = 7;
const fewDays = 3;
/** Days finished work may stay on a board: none, a day, three, a week, two weeks. */
const doneChoices = [0, 1, fewDays, daysInWeek, daysInWeek * 2] as const;

type Go = (change: Readonly<Record<string, unknown>>) => void;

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

function Fields({ view, go }: { readonly view: ItemsView; readonly go: Go }): ReactElement {
  const toggle = (field: ShownField, on: boolean): void => {
    const next = fieldChoices.filter((choice) =>
      choice === field ? on : view.fields.includes(choice),
    );
    go({ fields: next.join(",") });
  };
  return (
    <fieldset className="grid grid-cols-2 gap-1">
      <legend className="pb-1 text-xs text-muted-foreground">Fields</legend>
      {fieldChoices.map((field) => (
        <span key={field} className="flex items-center gap-2 text-sm">
          <Checkbox
            id={`field-${field}`}
            checked={view.fields.includes(field)}
            onCheckedChange={(checked) => {
              toggle(field, checked);
            }}
          />
          <Label htmlFor={`field-${field}`}>{field}</Label>
        </span>
      ))}
    </fieldset>
  );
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

function DisplayOptions({ view }: { readonly view: ItemsView }): ReactElement {
  const navigate = useNavigate({ from: "/items" });
  const go: Go = (change) => {
    navigate({ search: (before) => ({ ...before, ...change }) }).catch(reportError);
  };
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="sm" />}>
        <SettingsIcon />
        Display
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96">
        <div className="flex flex-col gap-3">
          <Choice
            label="Order"
            value={view.order}
            options={orders.map((order) => ({ label: orderLabels[order], value: order }))}
            onChange={(value) => {
              go({ order: orderOf(value) });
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
            options={doneChoices.map((days) => ({
              label: days === 0 ? "No time" : `${String(days)} days`,
              value: String(days),
            }))}
            onChange={(value) => {
              go({ done: Number(value) });
            }}
          />
          <Fields view={view} go={go} />
          <Highlights view={view} go={go} />
        </div>
      </PopoverContent>
    </Popover>
  );
}

export { DisplayOptions };
