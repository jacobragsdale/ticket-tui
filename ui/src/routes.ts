/* The board's routes, in AppShell: each page's title and icon in its staticData put it in the sidebar, the breadcrumbs
 * and the command palette, and each loads as its own chunk. Items keeps its query, area, layout, grouping and the
 * chosen item in its search parameters, read by validateItemsSearch, so a view is a link and a stale link opens as
 * the default rather than failing. */

import { AppShell, TableIcon, UserIcon } from "@basis/ui";
import { createRootRoute, createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { createElement } from "react";

import { usePageCommands } from "#board/commands.ts";
import { validateItemsSearch, validateTeamSearch } from "#board/search.ts";

function Shell(): ReturnType<typeof AppShell> {
  return createElement(AppShell, { appName: "ticket-tui", commands: usePageCommands() });
}

const rootRoute = createRootRoute({ component: Shell });

const homeRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/home.tsx"), "HomePage"),
  getParentRoute: () => rootRoute,
  path: "/",
});

const itemsRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/items.tsx"), "ItemsPage"),
  getParentRoute: () => rootRoute,
  path: "/items",
  staticData: { icon: TableIcon, title: "Items" },
  validateSearch: validateItemsSearch,
});

const teamRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/team.tsx"), "TeamPage"),
  getParentRoute: () => rootRoute,
  path: "/team",
  staticData: { icon: UserIcon, title: "Team" },
  validateSearch: validateTeamSearch,
});

const itemRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/item.tsx"), "ItemPage"),
  getParentRoute: () => rootRoute,
  path: "/items/$id",
  staticData: { title: "Item" },
});

const routeTree = rootRoute.addChildren([homeRoute, teamRoute, itemsRoute, itemRoute]);

export { routeTree };
