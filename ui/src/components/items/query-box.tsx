/* The query box, the toolbar's widest control. Its completion loads when the box is first focused (or the pointer comes
 * near it), so opening the page does not carry it; until then the box is a plain one that takes typing the same way. */

import { InputGroup, InputGroupAddon, InputGroupInput, SearchIcon } from "@basis/ui";
import { Suspense, lazy, useState } from "react";
import type { ReactElement } from "react";

import type {
  QueryBoxProps,
  QueryCombobox as QueryComboboxType,
} from "#components/items/query-combobox.tsx";

async function load(): Promise<{ readonly default: typeof QueryComboboxType }> {
  const loaded = await import("#components/items/query-combobox.tsx");
  return { default: loaded.QueryCombobox };
}

const QueryCombobox = lazy(load);

/** The box before its completion has loaded; focusing it asks for the completion, at the caret it was given. */
function PlainBox({
  props,
  onWanted,
}: {
  readonly props: QueryBoxProps;
  readonly onWanted?: (caret: number) => void;
}): ReactElement {
  const { value, onChange, inputRef } = props;
  return (
    <InputGroup
      size="sm"
      className="min-w-0 flex-1 basis-64"
      onPointerEnter={() => {
        load().catch(reportError);
      }}
    >
      <InputGroupInput
        ref={inputRef}
        aria-label="Query"
        autoComplete="off"
        spellCheck={false}
        placeholder="Filter: state:doing assignee:@me words…"
        value={value}
        onChange={(event) => {
          onChange(event.target.value, true);
        }}
        onFocus={(event) => {
          onWanted?.(event.currentTarget.selectionStart ?? value.length);
        }}
      />
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
    </InputGroup>
  );
}

function QueryBox(props: QueryBoxProps): ReactElement {
  const [caret, setCaret] = useState<number | undefined>();
  if (caret === undefined) {
    return <PlainBox props={props} onWanted={setCaret} />;
  }
  return (
    <Suspense fallback={<PlainBox props={props} />}>
      <QueryCombobox {...props} focusAt={caret} />
    </Suspense>
  );
}

export { QueryBox };
