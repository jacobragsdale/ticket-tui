/* What Items shows under its toolbar: the list, the board or the matrix of the rows matched, or, when nothing matches,
 * what to do next. */

import {
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Skeleton,
} from "@basis/ui";
import { Suspense, lazy } from "react";
import type { ReactElement } from "react";

import type { RowOutput } from "#api/client.ts";
import { boardColumnFieldOf, fieldOfGrouping } from "#board/items-pivot.ts";
import type { useItemActions } from "#board/item-actions.ts";
import type { useMatches } from "#board/matches.ts";
import type { ItemsView } from "#board/search.ts";
import type { useBoard } from "#board/store.ts";
import { queryChange, useGo } from "#components/items/go.ts";
import { useItemNavigation } from "#components/items/page-hooks.ts";
import { ItemBoard } from "#components/item-board.tsx";
import { ItemsTable } from "#components/items-table.tsx";

const Matrix = lazy(async () => {
  const loaded = await import("#components/items/matrix.tsx");
  return { default: loaded.Matrix };
});

/** What an empty result says, and the ways out of it: show the finished work it hides, or clear the filter. */
function NothingMatches({
  hidden,
  query,
}: {
  readonly hidden: number;
  readonly query: string;
}): ReactElement {
  const go = useGo();
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>Nothing matches</EmptyTitle>
        <EmptyDescription>
          {query.trim() === ""
            ? "There is no open work."
            : "No work item matches this filter. Take a filter off with its chip's ×, or start again."}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <div className="flex flex-wrap justify-center gap-2">
          {hidden > 0 ? (
            <Button
              variant="outline"
              onClick={() => {
                go({ finished: true });
              }}
            >
              Show {hidden} finished
            </Button>
          ) : null}
          {query.trim() === "" ? null : (
            <Button
              variant="outline"
              onClick={() => {
                go(queryChange(""));
              }}
            >
              Clear the filter
            </Button>
          )}
        </div>
      </EmptyContent>
    </Empty>
  );
}

interface LayoutProps {
  readonly view: ItemsView;
  readonly rows: readonly RowOutput[];
  readonly board: ReturnType<typeof useBoard>;
  readonly matches: ReturnType<typeof useMatches>;
  readonly actions: ReturnType<typeof useItemActions>;
  readonly selection: ReadonlySet<number>;
  readonly toggle: (id: number) => void;
}

function ShownLayout({ props }: { readonly props: LayoutProps }): ReactElement | null {
  const { choose, open } = useItemNavigation();
  const { view, rows, board, actions } = props;
  if (board.snapshot === undefined) {
    return null;
  }
  if (view.layout === "board") {
    return (
      <ItemBoard
        snapshot={board.snapshot}
        edit={actions.edit}
        rows={rows}
        across={boardColumnFieldOf(view.across) ?? "stage"}
        grouping={view.group}
        selected={view.sel}
        choose={choose}
        open={open}
      />
    );
  }
  if (view.layout === "matrix") {
    return (
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <Matrix
          rows={rows}
          down={fieldOfGrouping(view.group) ?? "assignee"}
          across={view.across}
          measure={view.measure}
          cell={view.cell}
          selected={view.sel}
          choose={choose}
          open={open}
          chips={props.matches.result?.chips ?? []}
        />
      </Suspense>
    );
  }
  return (
    <ItemsTable
      view={view}
      rows={rows}
      tones={{ highlighted: props.matches.result?.highlighted, rules: view.highlights }}
      selection={props.selection}
      toggle={props.toggle}
      choose={choose}
      open={open}
    />
  );
}

/** The layout of the rows matched, or what to do when none are. */
function ItemsLayout(props: LayoutProps): ReactElement {
  const { result } = props.matches;
  return result !== undefined && props.rows.length === 0 ? (
    <NothingMatches hidden={result.hiddenFinished} query={props.view.query} />
  ) : (
    <ShownLayout props={props} />
  );
}

export { ItemsLayout };
