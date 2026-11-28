/* The slim bar that shows while rows are ticked: how many, and what to do to all of them at once, the same editors the
 * keys open (S state, a assignee, e for the rest), and Clear (Ctrl A, ⌘A on a Mac). */

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EllipsisIcon,
  Kbd,
  XIcon,
} from "@basis/ui";
import type { ReactElement } from "react";

import type { Field } from "#api/client.ts";

const moreFields: readonly { readonly field: Field; readonly label: string }[] = [
  { field: "priority", label: "Priority" },
  { field: "iteration", label: "Sprint" },
  { field: "area", label: "Area" },
  { field: "tags", label: "Tags" },
];

function BulkBar({
  count,
  onEdit,
  onClear,
}: {
  readonly count: number;
  readonly onEdit: (field: Field) => void;
  readonly onClear: () => void;
}): ReactElement {
  return (
    <div
      role="toolbar"
      aria-label="Selected items"
      className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted px-2 py-1"
    >
      <span className="px-1 text-sm font-medium tabular-nums">{count} selected</span>
      <Button
        variant="outline"
        size="xs"
        onClick={() => {
          onEdit("state");
        }}
      >
        State <Kbd>S</Kbd>
      </Button>
      <Button
        variant="outline"
        size="xs"
        onClick={() => {
          onEdit("assignee");
        }}
      >
        Assign <Kbd>A</Kbd>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" size="xs" />}>
          <EllipsisIcon />
          More
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <div className="contents proportional-nums">
            {moreFields.map((entry) => (
              <DropdownMenuItem
                key={entry.field}
                onClick={() => {
                  onEdit(entry.field);
                }}
              >
                {entry.label}
              </DropdownMenuItem>
            ))}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button variant="ghost" size="xs" className="ml-auto" onClick={onClear}>
        <XIcon />
        Clear
      </Button>
    </div>
  );
}

export { BulkBar };
