/* The sidebar's Recent: the last work items opened, newest first, each `id title` opening its page. Pages note an item
 * opened with noteRecent; RecentWatcher notes the ones the address shows, an item's page or a peeked selection. */

import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@basis/ui";
import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import type { ReactElement } from "react";

import { noteRecent, useRecent } from "#board/recent.ts";
import { useBoard } from "#board/store.ts";
import { SectionLabel } from "#components/sidebar-label.tsx";

/** How many the sidebar lists. */
const shownRecent = 6;
/** How long a selection must rest on an item before it counts as opened, in milliseconds, so stepping through a list
 * with j and k does not fill Recent. */
const settle = 1500;

/** The item the address opens: an item's page, or the item a page has selected (`sel`, or Inbox's `item`). */
function openedIn(
  pathname: string,
  search: Readonly<Record<string, unknown>>,
): {
  readonly id: number | undefined;
  readonly page: boolean;
} {
  const page = /^\/items\/(?<id>\d+)$/u.exec(pathname)?.groups?.["id"];
  if (page !== undefined) {
    return { id: Number(page), page: true };
  }
  const chosen = search["sel"] ?? search["item"];
  return {
    // Inbox writes `item: 0` once its panel is closed: no item.
    id: typeof chosen === "number" && Number.isInteger(chosen) && chosen > 0 ? chosen : undefined,
    page: false,
  };
}

/** Notes each item the address opens in Recent: at once for an item's page, once a selection settles. */
function RecentWatcher(): null {
  const location = useRouterState({ select: (state) => state.location });
  const { id, page } = openedIn(location.pathname, location.search);
  useEffect(() => {
    const timer =
      id === undefined
        ? undefined
        : setTimeout(
            () => {
              noteRecent(id);
            },
            page ? 0 : settle,
          );
    return () => {
      clearTimeout(timer);
    };
  }, [id, page]);
  return null;
}

function SidebarRecent(): ReactElement | null {
  const recent = useRecent().slice(0, shownRecent);
  const { byId } = useBoard();
  if (recent.length === 0) {
    return null;
  }
  return (
    <SidebarGroup>
      <SidebarGroupLabel>
        <SectionLabel>Recent</SectionLabel>
      </SidebarGroupLabel>
      <SidebarMenu>
        {recent.map((id) => {
          const title = byId.get(id)?.title ?? "";
          return (
            <SidebarMenuItem key={id}>
              <SidebarMenuButton
                size="sm"
                tooltip={`${String(id)} ${title}`}
                render={<Link to="/items/$id" params={{ id: String(id) }} />}
              >
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{id}</span>
                <span>{title}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}

export { RecentWatcher, SidebarRecent };
