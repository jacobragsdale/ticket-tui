/* The query box with its completion, loaded when the box is first focused or the pointer comes near it: completion of
 * the token under the caret, a field's name while no colon is typed, then that field's values with how many rows each
 * would match. The list offers and never takes: it
 * opens only on a token it can complete, the arrows move through it, Tab takes the line marked (the first unless one
 * is), Enter takes one only once the arrows have marked it, and Escape closes it, a second Escape leaving the box. The
 * box's text is the query and only typing changes it, so plain typing and Enter are never held up. */

import {
  Combobox,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  InputGroupAddon,
  SearchIcon,
} from "@basis/ui";
import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement, RefObject } from "react";

import type { ChipOutput, FacetOutput, RowOutput } from "#api/client.ts";
import { complete, completions, tokenAt } from "#board/items-complete.ts";
import type { Completion, Token } from "#board/items-complete.ts";
import type { FilterContext } from "#board/items-filter.ts";

interface QueryBoxProps {
  readonly value: string;
  /** A new text; `replace` for typing, which replaces the history entry, else a completion, which pushes one. */
  readonly onChange: (text: string, replace: boolean) => void;
  readonly facets: readonly FacetOutput[];
  readonly rows: readonly RowOutput[];
  readonly chips: readonly ChipOutput[];
  readonly context: FilterContext;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  /** Where to focus the box and put its caret once it is drawn, when it takes over from the plain box in focus. */
  readonly focusAt?: number | undefined;
}

/** The changes to the text the box takes from the combobox: typing and pasting, never what it sets on a choice or a
 * close, which the completion writes itself. */
const typed: ReadonlySet<string> = new Set(["input-change", "input-paste"]);

function Line({ entry }: { readonly entry: Completion }): ReactElement {
  return (
    <ComboboxItem value={entry}>
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <span className="min-w-0 flex-1 truncate">{entry.label}</span>
        {entry.hint === undefined ? null : (
          <span className="max-w-40 truncate text-xs text-muted-foreground">{entry.hint}</span>
        )}
        {entry.count === undefined ? null : (
          <span className="w-8 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
            {entry.count}
          </span>
        )}
      </span>
    </ComboboxItem>
  );
}

/** Puts the caret where a completion left it, once the completed text is in the box, which is after the address has
 * changed. */
function useCaretAfter(
  inputRef: RefObject<HTMLInputElement | null>,
): (text: string, at: number) => void {
  const wanted = useRef<{ readonly text: string; readonly at: number } | undefined>(undefined);
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (wanted.current !== undefined && input?.value === wanted.current.text) {
      input.setSelectionRange(wanted.current.at, wanted.current.at);
      wanted.current = undefined;
    }
  });
  return (text, at) => {
    wanted.current = { at, text };
  };
}

interface Completing {
  readonly token: Token | undefined;
  readonly offered: readonly Completion[];
  readonly setCaret: (caret: number | undefined) => void;
  readonly setClosed: (closed: boolean) => void;
  readonly highlighted: Completion | undefined;
  readonly setHighlighted: (entry: Completion | undefined) => void;
  readonly take: (entry: Completion | undefined) => void;
}

function useCompleting(props: QueryBoxProps): Completing {
  const [caret, setCaret] = useState<number | undefined>();
  const [closed, setClosed] = useState(false);
  const [highlighted, setHighlighted] = useState<Completion | undefined>();
  const caretAfter = useCaretAfter(props.inputRef);
  const token = caret === undefined ? undefined : tokenAt(props.value, caret);
  const offered =
    token === undefined || closed
      ? []
      : completions(token.text, {
          chips: props.chips,
          context: props.context,
          facets: props.facets,
          rows: props.rows,
        });
  return {
    highlighted,
    offered,
    setCaret,
    setClosed,
    setHighlighted,
    take: (entry) => {
      if (entry !== undefined && token !== undefined) {
        const next = complete(props.value, token, entry);
        caretAfter(next.text, next.caret);
        setCaret(next.caret);
        setHighlighted(undefined);
        props.onChange(next.text, false);
      }
    },
    token,
  };
}

function keyHandler(state: Completing): (event: KeyboardEvent<HTMLInputElement>) => void {
  return (event) => {
    if (event.key === "Escape" && state.offered.length === 0) {
      event.currentTarget.blur();
    } else if (event.key === "Tab" && !event.shiftKey && state.offered.length > 0) {
      event.preventDefault();
      state.take(state.highlighted ?? state.offered[0]);
    }
  };
}

/** Focuses the box at `at` once it is drawn, as the plain box it replaced was. */
function useFocusAt(inputRef: RefObject<HTMLInputElement | null>, at: number | undefined): void {
  useLayoutEffect(() => {
    if (at !== undefined) {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(at, at);
    }
  }, [inputRef, at]);
}

function QueryCombobox(props: QueryBoxProps): ReactElement {
  const { value, onChange, inputRef, focusAt } = props;
  const state = useCompleting(props);
  useFocusAt(inputRef, focusAt);
  const readCaret = (input: HTMLInputElement): void => {
    state.setCaret(input.selectionStart ?? undefined);
  };
  return (
    <Combobox
      items={state.offered}
      filter={null}
      value={null}
      autoHighlight={false}
      open={state.offered.length > 0}
      onOpenChange={(open) => {
        if (!open) {
          state.setClosed(true);
        }
      }}
      inputValue={value}
      onInputValueChange={(text, details) => {
        if (typed.has(details.reason)) {
          state.setCaret(inputRef.current?.selectionStart ?? text.length);
          state.setClosed(false);
          onChange(text, true);
        }
      }}
      onItemHighlighted={(entry: Completion | undefined) => {
        state.setHighlighted(entry);
      }}
      onValueChange={(entry: Completion | null) => {
        state.take(entry ?? undefined);
      }}
      itemToStringLabel={(entry: Completion) => entry.label}
    >
      <ComboboxInput
        ref={inputRef}
        className="min-w-0 flex-1 basis-64"
        size="sm"
        showTrigger={false}
        aria-label="Query"
        autoComplete="off"
        spellCheck={false}
        placeholder="Filter: state:doing assignee:@me words…"
        onKeyDown={keyHandler(state)}
        onKeyUp={(event) => {
          readCaret(event.currentTarget);
        }}
        onSelect={(event) => {
          readCaret(event.currentTarget);
        }}
        onFocus={(event) => {
          readCaret(event.currentTarget);
        }}
        onBlur={() => {
          state.setCaret(undefined);
          state.setClosed(false);
        }}
      >
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
      </ComboboxInput>
      <ComboboxContent className="w-80">
        <div className="contents proportional-nums">
          <ComboboxList>
            {(entry: Completion) => <Line key={entry.key} entry={entry} />}
          </ComboboxList>
        </div>
      </ComboboxContent>
    </Combobox>
  );
}

export { QueryCombobox, type QueryBoxProps };
