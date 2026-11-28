/* The pinned views in the sidebar, below the pages, each with how many open work items it lists now, which opens
 * Items on the view. */

import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@basis/ui";
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";

import { useBoard } from "#board/store.ts";
import { searchOf, useViews } from "#board/views.ts";
import { SectionLabel } from "#components/sidebar-label.tsx";

function PinnedViews(): ReactElement | null {
  const views = useViews(useBoard().snapshot?.seq).filter((view) => view.pinned);
  if (views.length === 0) {
    return null;
  }
  return (
    <SidebarGroup>
      <SidebarGroupLabel>
        <SectionLabel>Pinned views</SectionLabel>
      </SidebarGroupLabel>
      <SidebarMenu>
        {views.map((view) => (
          <SidebarMenuItem key={view.name}>
            <SidebarMenuButton render={<Link to="/items" search={searchOf(view)} />}>
              <span>{view.name}</span>
            </SidebarMenuButton>
            <SidebarMenuBadge>
              <span className="tabular-nums">{view.count}</span>
            </SidebarMenuBadge>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}

export { PinnedViews };
