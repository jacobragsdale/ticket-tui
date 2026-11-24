/* The query's filters as chips under the query box, as the server reads them. Text and chips are one filter: typing
 * changes the chips, and a chip's × sets the text to the query the server says it leaves, so the page never takes a
 * query apart itself. */

import { Button, XIcon } from "@basis/ui";
import type { ReactElement } from "react";

import type { ChipOutput } from "#api/client.ts";

function FilterChips({
  chips,
  onRemove,
}: {
  readonly chips: readonly ChipOutput[];
  readonly onRemove: (without: string) => void;
}): ReactElement | null {
  if (chips.length === 0) {
    return null;
  }
  return (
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
  );
}

export { FilterChips };
