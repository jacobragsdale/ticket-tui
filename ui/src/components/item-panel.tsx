/* The peek panel every page shows its chosen item in: a strip with the previous and next item in the page's order, the
 * item's own page, Azure DevOps and Close, and under it the item's details, editable in place. Beside the list on a
 * wide screen; over the whole page on a narrow one. Escape closes it, `o` opens the item in Azure DevOps and `y`
 * copies its id, whichever page it is on. */

import {
  Button,
  ButtonLink,
  ChevronDownIcon,
  ChevronUpIcon,
  ExternalLinkIcon,
  Maximize2Icon,
  ShortcutScope,
  Skeleton,
  XIcon,
  useShortcut,
} from "@basis/ui";
import { Link, useRouter } from "@tanstack/react-router";
import { Suspense, lazy } from "react";
import type { ReactElement } from "react";

import type { RowOutput } from "#api/client.ts";
import type { ItemActions } from "#board/item-actions.ts";
import { copyText } from "#components/detail-actions.ts";

/* The details load when a panel first opens, so a page that opens with none does not carry them. */
const Detail = lazy(async () => {
  const loaded = await import("#components/detail.tsx");
  return { default: loaded.Detail };
});

interface ItemPanelProps {
  readonly id: number;
  readonly row: RowOutput | undefined;
  /** What edits the item: the page's `useItemActions`, whose dialog the page renders. */
  readonly actions: ItemActions;
  /** The ids in the page's order, for Previous and Next; without it they are left out. */
  readonly order?: readonly number[];
  /** Chooses another item, as Previous and Next do. */
  readonly onChoose: (id: number) => void;
  readonly onClose: () => void;
}

function Neighbours({
  id,
  order,
  onChoose,
}: {
  readonly id: number;
  readonly order: readonly number[];
  readonly onChoose: (id: number) => void;
}): ReactElement {
  const at = order.indexOf(id);
  const previous = at > 0 ? order[at - 1] : undefined;
  const next = at !== -1 && at < order.length - 1 ? order[at + 1] : undefined;
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Previous item"
        title="Previous item (k)"
        disabled={previous === undefined}
        onClick={() => {
          if (previous !== undefined) {
            onChoose(previous);
          }
        }}
      >
        <ChevronUpIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Next item"
        title="Next item (j)"
        disabled={next === undefined}
        onClick={() => {
          if (next !== undefined) {
            onChoose(next);
          }
        }}
      >
        <ChevronDownIcon />
      </Button>
      {at === -1 ? null : (
        <span className="text-xs text-muted-foreground tabular-nums">
          {at + 1} of {order.length}
        </span>
      )}
    </>
  );
}

/** The panel's keys, in its own scope, so they hold on every page that shows it. */
function PanelKeys({
  id,
  row,
  onClose,
}: {
  readonly id: number;
  readonly row: RowOutput | undefined;
  readonly onClose: () => void;
}): null {
  useShortcut("Escape", "Close the panel", onClose);
  useShortcut("o", "Open in Azure DevOps", () => {
    if (row !== undefined) {
      window.open(row.url, "_blank", "noreferrer");
    }
  });
  useShortcut("y", "Copy the id", () => {
    copyText(String(id), "Id");
  });
  return null;
}

function ItemPanel({ id, row, actions, order, onChoose, onClose }: ItemPanelProps): ReactElement {
  const router = useRouter();
  /* A link inside the details (a parent, a child, a sibling) is a step somewhere else, where Previous and Next only
   * move along the list: the page's `onChoose` replaces the address, so the step first leaves the item it came from
   * in the history, and Back returns to it. */
  const walk = (next: number): void => {
    router.history.push(router.state.location.href);
    onChoose(next);
  };
  return (
    <aside
      aria-label="Item"
      className="fixed inset-0 z-popup flex flex-col overflow-auto bg-background p-3 md:static md:z-auto md:w-96 md:shrink-0 md:border-l md:border-border md:p-0 md:pl-3"
    >
      <ShortcutScope name="Item">
        <PanelKeys id={id} row={row} onClose={onClose} />
      </ShortcutScope>
      <div className="flex items-center gap-1 pb-2">
        {order === undefined ? null : <Neighbours id={id} order={order} onChoose={onChoose} />}
        <span className="ml-auto flex items-center gap-1">
          <ButtonLink
            variant="ghost"
            size="icon-sm"
            aria-label="Open page"
            title="Open page (Enter)"
            render={<Link to="/items/$id" params={{ id: String(id) }} />}
          >
            <Maximize2Icon />
          </ButtonLink>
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
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close"
            title="Close (Esc)"
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </span>
      </div>
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <Detail
          id={id}
          row={row}
          onChoose={walk}
          onEditField={actions.handleEditField}
          onEdit={(field, value) => {
            actions.edit([id], field, value);
          }}
          onNewChild={
            row === undefined
              ? undefined
              : () => {
                  actions.newChild(row);
                }
          }
          onComment={(text) => {
            actions.comment(id, text);
          }}
          onSaveText={(field, text) => {
            actions.edit([id], field, text);
          }}
        />
      </Suspense>
    </aside>
  );
}

export { ItemPanel, type ItemPanelProps };
