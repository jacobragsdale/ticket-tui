/* The small parts a card and a list row share: the state, the priority and the code chip, each a Badge in the look
 * that says what it is, with words as well as colour. */

import { Badge } from "@basis/ui";
import type { ReactElement } from "react";

import type { RowOutput } from "#api/client.ts";

const stateLooks = {
  Completed: "success",
  InProgress: "info",
  Proposed: "outline",
  Removed: "ghost",
  Resolved: "secondary",
  Unknown: "outline",
} as const;

function StateBadge({ row }: { readonly row: RowOutput }): ReactElement {
  return <Badge variant={stateLooks[row.category]}>{row.state}</Badge>;
}

/** Only the two priorities that want attention stand out, as in the TUI. */
const priorityLooks: ReadonlyMap<number, "destructive" | "warning"> = new Map([
  [1, "destructive"],
  [2, "warning"],
]);

function PriorityBadge({ priority }: { readonly priority: number | null }): ReactElement | null {
  if (priority === null) {
    return null;
  }
  return <Badge variant={priorityLooks.get(priority) ?? "ghost"}>P{priority}</Badge>;
}

const codeWords = {
  approved: "PR approved",
  branch: "branch",
  draft: "draft PR",
  failing: "PR failing",
  merged: "merged",
  none: "",
  open: "PR open",
} as const;

const codeLooks = {
  approved: "success",
  branch: "outline",
  draft: "outline",
  failing: "destructive",
  merged: "secondary",
  none: "ghost",
  open: "info",
} as const;

function CodeChip({ code }: { readonly code: RowOutput["code"] }): ReactElement | null {
  if (code === "none") {
    return null;
  }
  return <Badge variant={codeLooks[code]}>{codeWords[code]}</Badge>;
}

export { CodeChip, PriorityBadge, StateBadge };
