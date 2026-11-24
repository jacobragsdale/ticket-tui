/* One work item's own page, which Enter opens from any list or board: its details in full, kept current with its
 * row, and editable as the panel beside a list is, with the same keys. */

import { ButtonLink, Page } from "@basis/ui";
import { getRouteApi } from "@tanstack/react-router";
import type { ReactElement } from "react";

import { useItemActions } from "#board/item-actions.ts";
import { useBoard } from "#board/store.ts";
import { Detail } from "#components/detail.tsx";

const route = getRouteApi("/items/$id");

function ItemPage(): ReactElement {
  const { id } = route.useParams();
  const board = useBoard();
  const number = Number(id);
  const row = board.byId.get(number);
  const actions = useItemActions(board.snapshot, row === undefined ? [] : [row]);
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
      {actions.dialog}
      <div className="max-w-3xl">
        <Detail
          id={number}
          row={row}
          onEditField={actions.handleEditField}
          onComment={(text) => {
            actions.comment(number, text);
          }}
          onSaveText={(field, text) => {
            actions.edit([number], field, text);
          }}
        />
      </div>
    </Page>
  );
}

export { ItemPage };
