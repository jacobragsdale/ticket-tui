/* The actions menu (`e`): every field of the chosen work items that can be changed, assign to me, and a new child,
 * each with the key that reaches it directly. Choosing one opens that field's editor or does it. */

import {
  CommandDialog,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@basis/ui";
import type { ReactElement } from "react";

import type { Field, RowOutput } from "#api/client.ts";
import { fieldLabels, subjectOf } from "#board/edits.ts";

/** The fields the actions menu lists, with the key that reaches each directly. */
const menuFields: readonly { readonly field: Field; readonly key?: string }[] = [
  { field: "state", key: "S" },
  { field: "assignee", key: "a" },
  { field: "title" },
  { field: "priority" },
  { field: "tags" },
  { field: "iteration" },
  { field: "area" },
];

function ActionsMenu({
  targets,
  pick,
  onClose,
}: {
  readonly targets: readonly RowOutput[];
  readonly pick: (choice: Field | "child" | "me" | "start") => void;
  readonly onClose: () => void;
}): ReactElement {
  const subject = subjectOf(targets.map((target) => target.id));
  // A title is one item's own: several items never take one title together.
  const fields = menuFields.filter(({ field }) => field !== "title" || targets.length === 1);
  return (
    <CommandDialog
      open
      title={`Actions · ${subject}`}
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
    >
      <div className="contents proportional-nums">
        <Command label={`Actions · ${subject}`}>
          <CommandInput placeholder={`Change ${subject}`} />
          <CommandList>
            <CommandEmpty>Nothing matches.</CommandEmpty>
            <CommandGroup heading={`Actions · ${subject}`}>
              {fields.map(({ field, key }) => (
                <CommandItem
                  key={field}
                  onSelect={() => {
                    pick(field);
                  }}
                >
                  {fieldLabels[field]}
                  {key === undefined ? null : <CommandShortcut>{key}</CommandShortcut>}
                </CommandItem>
              ))}
              <CommandItem
                onSelect={() => {
                  pick("me");
                }}
              >
                Assign to me<CommandShortcut>I</CommandShortcut>
              </CommandItem>
              {targets.length === 1 ? (
                <CommandItem
                  onSelect={() => {
                    pick("child");
                  }}
                >
                  New child<CommandShortcut>N</CommandShortcut>
                </CommandItem>
              ) : null}
              {targets.length === 1 ? (
                <CommandItem
                  onSelect={() => {
                    pick("start");
                  }}
                >
                  Copy branch and start<CommandShortcut>B</CommandShortcut>
                </CommandItem>
              ) : null}
            </CommandGroup>
          </CommandList>
        </Command>
      </div>
    </CommandDialog>
  );
}

export { ActionsMenu };
