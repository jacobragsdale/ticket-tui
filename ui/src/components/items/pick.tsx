/* One choice of the toolbar's, such as what a list groups by: a button that reads "Group: Assignee" and opens a menu of
 * the options, the chosen one marked. */

import {
  Button,
  ChevronDownIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@basis/ui";
import type { ReactElement } from "react";

function Pick<Choice extends string>({
  label,
  value,
  options,
  onChange,
}: {
  readonly label: string;
  readonly value: Choice;
  readonly options: readonly { readonly value: Choice; readonly label: string }[];
  readonly onChange: (value: Choice) => void;
}): ReactElement {
  const chosen = options.find((entry) => entry.value === value)?.label ?? value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}>
        <span className="text-muted-foreground">{label}</span>
        {chosen}
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <div className="contents proportional-nums">
          <DropdownMenuGroup>
            <DropdownMenuLabel>{label}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={value}
              onValueChange={(next: unknown) => {
                const found = options.find((entry) => entry.value === next);
                if (found !== undefined) {
                  onChange(found.value);
                }
              }}
            >
              {options.map((entry) => (
                <DropdownMenuRadioItem key={entry.value} value={entry.value} closeOnClick>
                  {entry.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { Pick };
