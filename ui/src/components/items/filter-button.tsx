/* The Filter button: a popover whose inside, the fields and their values, loads when it is first opened, so the
 * page's first load does not carry it. */

import { Button, FunnelIcon, Popover, PopoverContent, PopoverTrigger } from "@basis/ui";
import { Suspense, lazy } from "react";
import type { ReactElement } from "react";

import type { FilterMenuProps } from "#components/items/filter-menu.tsx";

const FilterPanel = lazy(async () => {
  const loaded = await import("#components/items/filter-menu.tsx");
  return { default: loaded.FilterPanel };
});

function FilterMenu(props: FilterMenuProps): ReactElement {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="sm" />}>
        <FunnelIcon />
        Filter
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72" aria-label="Filter">
        <Suspense fallback={null}>
          <FilterPanel props={props} />
        </Suspense>
      </PopoverContent>
    </Popover>
  );
}

export { FilterMenu };
