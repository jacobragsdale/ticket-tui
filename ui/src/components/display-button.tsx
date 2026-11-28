/* The Items page's Display button: a popover whose inside, the display options, loads when it is first opened, so
 * the page's first load does not carry it. */

import { Button, Popover, PopoverContent, PopoverTrigger, SettingsIcon } from "@basis/ui";
import { Suspense, lazy } from "react";
import type { ReactElement } from "react";

import type { ItemsView } from "#board/search.ts";

const DisplayPanel = lazy(async () => {
  const loaded = await import("#components/display-options.tsx");
  return { default: loaded.DisplayPanel };
});

function DisplayOptions({ view }: { readonly view: ItemsView }): ReactElement {
  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="outline" size="sm" aria-label="Display" title="Display" />}
      >
        <SettingsIcon />
        <span className="max-2xl:sr-only">Display</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96" aria-label="Display options">
        <div className="contents proportional-nums">
          <Suspense fallback={null}>
            <DisplayPanel view={view} />
          </Suspense>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export { DisplayOptions };
