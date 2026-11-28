/* The digits move between the pages, in the plan's order: Today, Team, Attention, Sprint, Hours, Items, Inbox, then
 * Insights, which came later and so takes 8. The TUI's digits switch its tabs the same way. */

import { useShortcut } from "@basis/ui";
import { useNavigate } from "@tanstack/react-router";

const pages = [
  "/today",
  "/team",
  "/attention",
  "/sprint",
  "/hours",
  "/items",
  "/inbox",
  "/insights",
] as const;
const titles = [
  "Today",
  "Team",
  "Attention",
  "Sprint",
  "Hours",
  "Items",
  "Inbox",
  "Insights",
] as const;

function usePageKey(index: number): void {
  const navigate = useNavigate();
  useShortcut(String(index + 1), `Go to ${titles[index] ?? ""}`, () => {
    navigate({ to: pages[index] ?? "/today" }).catch(reportError);
  });
}

/* One hook call per page, in a fixed order, as hooks must be called. */
const [today, team, attention, sprint, hours, items, inbox, insights] = pages.map(
  (_, index) => index,
);

function useNavKeys(): void {
  usePageKey(today ?? 0);
  usePageKey(team ?? 0);
  usePageKey(attention ?? 0);
  usePageKey(sprint ?? 0);
  usePageKey(hours ?? 0);
  usePageKey(items ?? 0);
  usePageKey(inbox ?? 0);
  usePageKey(insights ?? 0);
}

export { useNavKeys };
