/* One work item's own page, which Enter opens from any list or board: its details in full, a main column to read and
 * a rail of facts beside it, kept current with its row and editable as the panel beside a list is, with the same
 * keys. Back returns where it came from; the previous and next item under the same parent are a step away. */

import {
  ArrowLeftIcon,
  Button,
  ButtonLink,
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  Page,
  useShortcut,
} from "@basis/ui";
import { Link, getRouteApi, useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router";
import type { ReactElement } from "react";

import type { RowOutput } from "#api/client.ts";
import { useItemActions } from "#board/item-actions.ts";
import { useBoard } from "#board/store.ts";
import { Detail, NotFound } from "#components/detail.tsx";
import { siblingsOf } from "#components/detail-model.ts";
import { copyText } from "#components/detail-actions.ts";

const route = getRouteApi("/items/$id");

function SiblingLink({
  row,
  next,
}: {
  readonly row: RowOutput | undefined;
  readonly next: boolean;
}): ReactElement {
  const label = next ? "Next sibling" : "Previous sibling";
  const icon = next ? <ChevronRightIcon /> : <ChevronLeftIcon />;
  if (row === undefined) {
    return (
      <Button variant="ghost" size="icon-sm" aria-label={label} title={label} disabled>
        {icon}
      </Button>
    );
  }
  return (
    <ButtonLink
      variant="ghost"
      size="icon-sm"
      aria-label={`${label}: ${String(row.id)} ${row.title}`}
      title={`${label}: ${String(row.id)} ${row.title}`}
      render={<Link to="/items/$id" params={{ id: String(row.id) }} replace />}
    >
      {icon}
    </ButtonLink>
  );
}

function usePageKeys(row: RowOutput | undefined, id: string): void {
  useShortcut("o", "Open in Azure DevOps", () => {
    if (row !== undefined) {
      window.open(row.url, "_blank", "noreferrer");
    }
  });
  useShortcut("y", "Copy the id", () => {
    copyText(id, "Id");
  });
}

/** Back where the page came from (Items when it was opened directly), the siblings either side, and Azure DevOps. */
function PageActions({
  row,
  rows,
}: {
  readonly row: RowOutput | undefined;
  readonly rows: readonly RowOutput[];
}): ReactElement {
  const router = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  const siblings = siblingsOf(rows, row);
  return (
    <span className="flex items-center gap-1">
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          if (canGoBack) {
            router.history.back();
          } else {
            navigate({ to: "/items" }).catch(reportError);
          }
        }}
      >
        <ArrowLeftIcon data-icon="inline-start" />
        Back
      </Button>
      {siblings.count > 1 ? (
        <span className="flex items-center gap-0.5">
          <SiblingLink row={siblings.previous} next={false} />
          <SiblingLink row={siblings.next} next />
        </span>
      ) : null}
      {row === undefined ? null : (
        <ButtonLink
          href={row.url}
          target="_blank"
          rel="noreferrer"
          variant="ghost"
          size="icon-sm"
          aria-label="Open in Azure DevOps"
          title="Open in Azure DevOps (o)"
        >
          <ExternalLinkIcon />
        </ButtonLink>
      )}
    </span>
  );
}

function ItemPage(): ReactElement {
  const { id } = route.useParams();
  const board = useBoard();
  const number = Number(id);
  const row = board.byId.get(number);
  const actions = useItemActions(board.snapshot, row === undefined ? [] : [row]);
  usePageKeys(row, id);
  // An address such as /items/abc names no work item: say so rather than ask for /items/NaN.
  if (!Number.isInteger(number) || number <= 0) {
    return (
      <Page title={`Item ${id}`} breadcrumb={id}>
        <NotFound id={id} />
      </Page>
    );
  }
  return (
    <Page
      title={row === undefined ? `Item ${id}` : row.title}
      breadcrumb={id}
      actions={<PageActions row={row} rows={board.snapshot?.rows ?? []} />}
    >
      {actions.dialog}
      <Detail
        id={number}
        row={row}
        layout="page"
        onEditField={actions.handleEditField}
        onComment={(text) => {
          actions.comment(number, text);
        }}
        onSaveText={(field, text) => {
          actions.edit([number], field, text);
        }}
        onEdit={(field, value) => {
          actions.edit([number], field, value);
        }}
        onNewChild={
          row === undefined
            ? undefined
            : () => {
                actions.newChild(row);
              }
        }
      />
    </Page>
  );
}

export { ItemPage };
