/* The pinned views in the sidebar, below the pages, each with how many open work items it lists now. */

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

function PinnedViews(): ReactElement | null {
  const views = useViews(useBoard().snapshot?.seq).filter((view) => view.pinned);
  if (views.length === 0) {
    return null;
  }
  return (
    <SidebarGroup>
      <SidebarGroupLabel>Pinned views</SidebarGroupLabel>
      <SidebarMenu>
        {views.map((view) => (
          <SidebarMenuItem key={view.name}>
            <SidebarMenuButton render={<Link to="/items" search={searchOf(view)} />}>
              <span>{view.name}</span>
            </SidebarMenuButton>
            <SidebarMenuBadge>{view.count}</SidebarMenuBadge>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}

export { PinnedViews };
