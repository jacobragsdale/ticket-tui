/* One work item's own page, which Enter opens from any list or board: its details in full, kept current with its
 * row. */

import { ButtonLink, Page } from "@basis/ui";
import { getRouteApi } from "@tanstack/react-router";
import type { ReactElement } from "react";

import { useBoard } from "#board/store.ts";
import { Detail } from "#components/detail.tsx";

const route = getRouteApi("/items/$id");

function ItemPage(): ReactElement {
  const { id } = route.useParams();
  const board = useBoard();
  const number = Number(id);
  const row = board.byId.get(number);
  return (
    <Page
      title={row === undefined ? `Item ${id}` : `${id} ${row.title}`}
      breadcrumb={id}
      actions={
        <ButtonLink href="/items" variant="outline" size="sm">
          Back to items
        </ButtonLink>
      }
    >
      <div className="max-w-3xl">
        <Detail id={number} row={row} />
      </div>
    </Page>
  );
}

export { ItemPage };
