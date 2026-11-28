/* The Items page's toolbar, one bar: the saved views, the query box as its widest control, the Filter button, the
 * layout (list, board or matrix) and the choices that belong to it (a list's grouping; a board's columns and lanes; a
 * matrix's rows, columns and measure), the summary strip's switch, and Display. Each writes the page's address, so the
 * address is the view, and a change of view pushes history. How the sync is going is the shell header's. */

import {
  BarChart3Icon,
  Columns3Icon,
  MenuIcon,
  TableIcon,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
} from "@basis/ui";
import type { ReactElement, RefObject } from "react";

import type { ChipOutput, FacetOutput, RowOutput, ViewOutput } from "#api/client.ts";
import type { FilterContext } from "#board/items-filter.ts";
import {
  boardColumnFields,
  groupingOfField,
  pivotFields,
  pivotLabels,
} from "#board/items-pivot.ts";
import type { PivotField } from "#board/items-pivot.ts";
import { groupingLabels, groupings } from "#board/rows.ts";
import type { Grouping } from "#board/rows.ts";
import type { ItemsView } from "#board/search.ts";
import { DisplayOptions } from "#components/display-button.tsx";
import { FilterMenu } from "#components/items/filter-button.tsx";
import { queryChange, useGo } from "#components/items/go.ts";
import { Pick } from "#components/items/pick.tsx";
import { QueryBox } from "#components/items/query-box.tsx";
import { ViewMenu } from "#components/view-menu.tsx";

interface ItemsToolbarProps {
  readonly view: ItemsView;
  readonly views: readonly ViewOutput[];
  readonly facets: readonly FacetOutput[];
  readonly chips: readonly ChipOutput[];
  /** The rows shown, which the code and signal values are counted over. */
  readonly rows: readonly RowOutput[];
  readonly context: FilterContext;
  readonly inputRef: RefObject<HTMLInputElement | null>;
}

const groupOptions = groupings.map((grouping) => ({
  label: groupingLabels[grouping],
  value: grouping,
}));

/** A matrix's rows: any field of a pivot, by the grouping that stands for it. */
const rowOptions = pivotFields.map((field) => ({
  label: pivotLabels[field],
  value: groupingOfField(field),
}));

function fieldOptions(
  fields: readonly PivotField[],
): readonly { value: PivotField; label: string }[] {
  return fields.map((field) => ({ label: pivotLabels[field], value: field }));
}

/** The lanes a board may have: none, or any grouping but a tag's, where a card would sit in several lanes. */
const laneOptions = groupOptions.filter((entry) => entry.value !== "tag");

function LayoutControls({ view }: { readonly view: ItemsView }): ReactElement {
  const go = useGo();
  const setGroup = (group: Grouping): void => {
    go({ cell: undefined, group: group === "none" ? undefined : group });
  };
  const setAcross = (across: PivotField): void => {
    go({ cell: undefined, columns: across === "stage" ? undefined : across });
  };
  if (view.layout === "board") {
    const across = boardColumnFields.find((field) => field === view.across) ?? "stage";
    return (
      <>
        <Pick
          label="Columns"
          value={across}
          options={fieldOptions(boardColumnFields)}
          onChange={setAcross}
        />
        <Pick label="Lanes" value={view.group} options={laneOptions} onChange={setGroup} />
      </>
    );
  }
  if (view.layout === "matrix") {
    const down = rowOptions.some((entry) => entry.value === view.group) ? view.group : "assignee";
    return (
      <>
        <Pick label="Rows" value={down} options={rowOptions} onChange={setGroup} />
        <Pick
          label="Columns"
          value={view.across}
          options={fieldOptions(pivotFields)}
          onChange={setAcross}
        />
        <Pick
          label="Measure"
          value={view.measure}
          options={[
            { label: "Count", value: "count" },
            { label: "Remaining hours", value: "hours" },
          ]}
          onChange={(measure) => {
            go({ measure: measure === "hours" ? "hours" : undefined });
          }}
        />
      </>
    );
  }
  return <Pick label="Group" value={view.group} options={groupOptions} onChange={setGroup} />;
}

function ItemsToolbar({
  view,
  views,
  facets,
  chips,
  rows,
  context,
  inputRef,
}: ItemsToolbarProps): ReactElement {
  const go = useGo();
  const setQuery = (query: string, replace: boolean): void => {
    go(queryChange(query), { replace });
  };
  return (
    <div role="toolbar" aria-label="Items" className="flex flex-wrap items-center gap-2">
      <ViewMenu views={views} view={view} />
      <QueryBox
        value={view.query}
        onChange={setQuery}
        facets={facets}
        rows={rows}
        chips={chips}
        context={context}
        inputRef={inputRef}
      />
      <FilterMenu
        query={view.query}
        onQuery={(query) => {
          setQuery(query, false);
        }}
        facets={facets}
        rows={rows}
        chips={chips}
        context={context}
      />
      <ToggleGroup
        aria-label="Layout"
        variant="outline"
        size="sm"
        value={[view.layout]}
        onValueChange={(value) => {
          const [layout] = value;
          if (layout === undefined) {
            return;
          }
          go({
            cell: undefined,
            layout: layout === "board" || layout === "matrix" ? layout : undefined,
          });
        }}
      >
        <ToggleGroupItem value="list" aria-label="List" title="List">
          <MenuIcon />
          <span className="max-2xl:sr-only">List</span>
        </ToggleGroupItem>
        <ToggleGroupItem value="board" aria-label="Board" title="Board">
          <Columns3Icon />
          <span className="max-2xl:sr-only">Board</span>
        </ToggleGroupItem>
        <ToggleGroupItem value="matrix" aria-label="Matrix" title="Matrix">
          <TableIcon />
          <span className="max-2xl:sr-only">Matrix</span>
        </ToggleGroupItem>
      </ToggleGroup>
      <LayoutControls view={view} />
      <Toggle
        variant="outline"
        size="sm"
        aria-label="Summary"
        title="Summary"
        pressed={view.summary}
        onPressedChange={(pressed) => {
          go({ summary: pressed ? true : undefined });
        }}
      >
        <BarChart3Icon />
        <span className="max-2xl:sr-only">Summary</span>
      </Toggle>
      <DisplayOptions view={view} />
    </div>
  );
}

export { ItemsToolbar };
