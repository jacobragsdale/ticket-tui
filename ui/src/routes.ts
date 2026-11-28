/* The board's routes, in AppShell: each page's title and icon in its staticData put it in the sidebar, the breadcrumbs
 * and the command palette, and each loads as its own chunk. Items keeps its query, area, layout, grouping and the
 * chosen item in its search parameters, read by validateItemsSearch, so a view is a link and a stale link opens as
 * the default rather than failing. */

import {
  AppShell,
  CircleExclamationPointIcon,
  CalendarIcon,
  ClockIcon,
  InboxIcon,
  SunIcon,
  TableIcon,
  UsersIcon,
} from "@basis/ui";
import { createRootRoute, createRoute, lazyRouteComponent } from "@tanstack/react-router";
import { Fragment, createElement } from "react";

import { useBadges } from "#board/badges.ts";
import { useNavKeys } from "#board/nav-keys.ts";
import { PinnedViews } from "#components/pinned-views.tsx";
import { usePageCommands } from "#board/commands.ts";
import {
  validateAttentionSearch,
  validateHoursSearch,
  validateInboxSearch,
  validateItemsSearch,
  validateSprintSearch,
  validateTeamSearch,
  validateTodaySearch,
} from "#board/search.ts";

/** Binds the digits; drawn inside the shell, below its shortcut provider. */
function NavKeys(): null {
  useNavKeys();
  return null;
}

function Shell(): ReturnType<typeof AppShell> {
  return createElement(AppShell, {
    appName: "ticket-tui",
    badges: useBadges(),
    commands: usePageCommands(),
    sidebarSections: createElement(
      Fragment,
      null,
      createElement(NavKeys),
      createElement(PinnedViews),
    ),
  });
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

const todayRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/today.tsx"), "TodayPage"),
  getParentRoute: () => rootRoute,
  path: "/today",
  staticData: { icon: SunIcon, title: "Today" },
  validateSearch: validateTodaySearch,
});

const attentionRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/attention.tsx"), "AttentionPage"),
  getParentRoute: () => rootRoute,
  path: "/attention",
  staticData: { icon: CircleExclamationPointIcon, title: "Attention" },
  validateSearch: validateAttentionSearch,
});

const sprintRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/sprint.tsx"), "SprintPage"),
  getParentRoute: () => rootRoute,
  path: "/sprint",
  staticData: { icon: CalendarIcon, title: "Sprint" },
  validateSearch: validateSprintSearch,
});

const inboxRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/inbox.tsx"), "InboxPage"),
  getParentRoute: () => rootRoute,
  path: "/inbox",
  staticData: { icon: InboxIcon, title: "Inbox" },
  validateSearch: validateInboxSearch,
});

const personRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/person.tsx"), "PersonPage"),
  getParentRoute: () => rootRoute,
  path: "/people/$name",
});

const hoursRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/hours.tsx"), "HoursPage"),
  getParentRoute: () => rootRoute,
  path: "/hours",
  staticData: { icon: ClockIcon, title: "Hours" },
  validateSearch: validateHoursSearch,
});

const teamRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/team.tsx"), "TeamPage"),
  getParentRoute: () => rootRoute,
  path: "/team",
  staticData: { icon: UsersIcon, title: "Team" },
  validateSearch: validateTeamSearch,
});

const itemRoute = createRoute({
  component: lazyRouteComponent(async () => import("./pages/item.tsx"), "ItemPage"),
  getParentRoute: () => rootRoute,
  path: "/items/$id",
  staticData: { title: "Item" },
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  todayRoute,
  teamRoute,
  attentionRoute,
  sprintRoute,
  hoursRoute,
  itemsRoute,
  inboxRoute,
  personRoute,
  itemRoute,
]);

export { routeTree };
