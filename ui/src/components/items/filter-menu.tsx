/* The inside of the Filter button's popover, loaded when it first opens: the fields to filter by, each opening its
 * values with how many rows each would match and a tick on those the query asks for. Choosing a value adds its token
 * to the query, or takes it out; typing narrows the values, across every field until one is open. The query's text
 * stays the filter: this only writes it. */

import { Button, CheckIcon, ChevronLeftIcon, ChevronRightIcon, Input } from "@basis/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import type { ChipOutput, FacetOutput, RowOutput } from "#api/client.ts";
import { filterSpecs, matchesText, optionsFor, toggled } from "#board/items-filter.ts";
import type { FilterContext, FilterOption, FilterSpec } from "#board/items-filter.ts";

interface FilterMenuProps {
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly facets: readonly FacetOutput[];
  readonly rows: readonly RowOutput[];
  readonly chips: readonly ChipOutput[];
  readonly context: FilterContext;
}

/** How many of a field's values show while typing narrows every field at once. */
const perField = 5;

function OptionLine({
  entry,
  onPick,
}: {
  readonly entry: FilterOption;
  readonly onPick: () => void;
}): ReactElement {
  return (
    <li>
      <button
        type="button"
        aria-pressed={entry.selected}
        title={entry.hint ?? entry.label}
        className="flex min-h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
        onClick={onPick}
      >
        <span className="flex size-4 shrink-0 items-center">
          {entry.selected ? <CheckIcon className="size-4" /> : null}
        </span>
        <span className="min-w-0 flex-1 truncate">{entry.label}</span>
        {entry.count === undefined ? null : (
          <span className="text-xs text-muted-foreground tabular-nums">{entry.count}</span>
        )}
      </button>
    </li>
  );
}

function FieldList({
  specs,
  options,
  onOpen,
}: {
  readonly specs: readonly FilterSpec[];
  readonly options: (spec: FilterSpec) => readonly FilterOption[];
  readonly onOpen: (spec: FilterSpec) => void;
}): ReactElement {
  return (
    <ul aria-label="Fields" className="flex flex-col">
      {specs.map((spec) => {
        const chosen = options(spec).filter((entry) => entry.selected).length;
        return (
          <li key={spec.key}>
            <button
              type="button"
              className="flex min-h-8 w-full items-center gap-2 rounded-sm px-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              onClick={() => {
                onOpen(spec);
              }}
            >
              <span className="flex-1">{spec.label}</span>
              {chosen > 0 ? (
                <span className="text-xs text-muted-foreground tabular-nums">{chosen} chosen</span>
              ) : null}
              <ChevronRightIcon />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function FilterPanel({ props }: { readonly props: FilterMenuProps }): ReactElement {
  const [text, setText] = useState("");
  const [field, setField] = useState<FilterSpec | undefined>();
  const options = (spec: FilterSpec): readonly FilterOption[] => optionsFor(spec.key, props);
  const pick = (entry: FilterOption): void => {
    props.onQuery(toggled(props.query, entry, props.chips));
  };
  const lines = (spec: FilterSpec, limit?: number): ReactElement | null => {
    const shown = options(spec).filter((entry) => matchesText(entry, text));
    if (shown.length === 0) {
      return null;
    }
    return (
      <ul aria-label={spec.label} className="flex flex-col">
        {shown.slice(0, limit).map((entry) => (
          <OptionLine
            key={entry.token}
            entry={entry}
            onPick={() => {
              pick(entry);
            }}
          />
        ))}
      </ul>
    );
  };
  const narrowing = text.trim() !== "";
  const allLines = filterSpecs.flatMap((spec) => {
    const found = lines(spec, perField);
    return found === null
      ? []
      : [
          <section key={spec.key} className="flex flex-col">
            <h3 className="px-2 pt-2 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {spec.label}
            </h3>
            {found}
          </section>,
        ];
  });
  const body = (): ReactElement | readonly ReactElement[] => {
    if (field !== undefined) {
      return (
        lines(field) ?? <p className="px-2 py-2 text-sm text-muted-foreground">No value matches.</p>
      );
    }
    if (narrowing) {
      return allLines.length === 0 ? (
        <p className="px-2 py-2 text-sm text-muted-foreground">No value matches.</p>
      ) : (
        allLines
      );
    }
    return <FieldList specs={filterSpecs} options={options} onOpen={setField} />;
  };
  return (
    <div className="flex flex-col gap-2 proportional-nums">
      <div className="flex items-center gap-1">
        {field === undefined ? null : (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Back to the fields"
            onClick={() => {
              setField(undefined);
              setText("");
            }}
          >
            <ChevronLeftIcon />
          </Button>
        )}
        <Input
          size="sm"
          aria-label={
            field === undefined ? "Find a value" : `Find among ${field.label.toLowerCase()}`
          }
          placeholder={field === undefined ? "Filter by…" : `${field.label}…`}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
      </div>
      <div className="flex max-h-80 flex-col overflow-y-auto">{body()}</div>
    </div>
  );
}

export { FilterPanel, type FilterMenuProps };
