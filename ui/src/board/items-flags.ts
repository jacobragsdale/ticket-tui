/* The flags the grammar knows (`is:`, `has:`, `no:`) that Items' Filter menu and query box offer, each counted on the
 * rows shown where a row says whether it has it. */

import type { RowOutput } from "#api/client.ts";
import type { FilterOption } from "#board/items-filter.ts";
import { quietFrom } from "#board/rows.ts";

/** The flags the grammar knows that the menu offers, with what counts them on a row where a row says. */
const flags: readonly {
  readonly token: string;
  readonly label: string;
  readonly has?: (row: RowOutput) => boolean;
}[] = [
  { has: (row) => row.blocked, label: "Blocked", token: "is:blocked" },
  { has: (row) => row.stuck, label: "Stuck", token: "is:stuck" },
  { has: (row) => row.untouched, label: "Untouched", token: "is:untouched" },
  { has: (row) => (row.quiet ?? 0) >= quietFrom, label: "Quiet", token: "is:quiet" },
  { has: (row) => row.carried > 0, label: "Carried over", token: "is:carried" },
  { label: "New to me", token: "is:new" },
  { has: (row) => row.age !== null, label: "Started", token: "is:started" },
  { has: (row) => row.pullRequests.length > 0, label: "Has a pull request", token: "has:pr" },
  { has: (row) => row.pullRequests.length === 0, label: "No pull request", token: "no:pr" },
  { has: (row) => row.code !== "none", label: "Has a branch", token: "has:branch" },
  { has: (row) => row.parent !== null, label: "Has a parent", token: "has:parent" },
  { has: (row) => row.parent === null, label: "No parent", token: "no:parent" },
  { has: (row) => row.childrenTotal > 0, label: "Has children", token: "has:children" },
  { has: (row) => row.tags.length === 0, label: "No tags", token: "no:tags" },
  { label: "No estimate", token: "no:estimate" },
];

/** The flags as lines, each counted over the rows shown where a row says, and marked when the query asks for it. */
function flagOptions(
  rows: readonly RowOutput[],
  asked: (token: string) => boolean,
): readonly FilterOption[] {
  return flags.map((flag) => ({
    chip: flag.token,
    count:
      flag.has === undefined ? undefined : rows.filter((row) => flag.has?.(row) === true).length,
    label: flag.label,
    selected: asked(flag.token),
    token: flag.token,
  }));
}

export { flagOptions };
