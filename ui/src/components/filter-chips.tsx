/* The query's filters as chips under the toolbar, as the server reads them, and at their end how many rows show and how
 * many finished ones the query leaves out, which a click shows. Text and chips are one filter: typing changes the
 * chips, and a chip's × sets the text to the query the server says it leaves, so the page never takes a query apart
 * itself. */

import { Button, XIcon } from "@basis/ui";
import type { ReactElement } from "react";

import type { ChipOutput } from "#api/client.ts";

function FilterChips({
  chips,
  onRemove,
  shown,
  hidden,
  unknown,
  finished,
  onFinished,
}: {
  readonly chips: readonly ChipOutput[];
  readonly onRemove: (without: string) => void;
  /** How many rows show. */
  readonly shown: number;
  /** How many finished rows the query leaves out. */
  readonly hidden: number;
  /** The `word:value` terms whose word names no field, searched for as text. */
  readonly unknown: readonly string[];
  /** Whether finished work shows; a button turns it on and off. */
  readonly finished: boolean;
  readonly onFinished: (shown: boolean) => void;
}): ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {chips.length === 0 ? null : (
        <ul aria-label="Filters" className="flex flex-wrap gap-1">
          {chips.map((chip) => (
            <li key={chip.label}>
              <Button
                variant="secondary"
                size="xs"
                aria-label={`Remove ${chip.label}`}
                onClick={() => {
                  onRemove(chip.without);
                }}
              >
                {chip.label}
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
        <span className="tabular-nums">{shown} shown</span>
        {hidden > 0 ? (
          <>
            <span aria-hidden>·</span>
            <Button
              variant="link"
              size="xs"
              title="Show finished work too"
              onClick={() => {
                onFinished(true);
              }}
            >
              <span className="tabular-nums">{hidden}</span> finished hidden
            </Button>
          </>
        ) : null}
        {finished ? (
          <>
            <span aria-hidden>·</span>
            <Button
              variant="link"
              size="xs"
              onClick={() => {
                onFinished(false);
              }}
            >
              Hide finished
            </Button>
          </>
        ) : null}
        {unknown.length > 0 ? (
          <>
            <span aria-hidden>·</span>
            <span>searched as text: {unknown.join(", ")}</span>
          </>
        ) : null}
      </p>
    </div>
  );
}

export { FilterChips };
