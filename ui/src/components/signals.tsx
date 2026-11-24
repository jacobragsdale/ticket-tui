/* A work item's signals as a card and a list row show them: the age bar, the days in progress, the sprints it has
 * been carried through, quiet days, and blocked. Each says its meaning in words to a screen reader as well as by its
 * glyph and colour. The numbers come from the server; nothing here decides what they mean. */

import { Badge } from "@basis/ui";
import type { ReactElement } from "react";

import type { RowOutput } from "#api/client.ts";
import { quietFrom } from "#board/rows.ts";

/** The age bar's glyph for each band: under the 50th percentile, to the 70th, to the 85th, past it. */
const bars = ["▂", "▅", "▇", "█"] as const;
const barLooks = [
  "text-muted-foreground",
  "text-foreground",
  "text-warning",
  "text-destructive",
] as const;

function AgeBar({ row }: { readonly row: RowOutput }): ReactElement | null {
  if (row.age === null) {
    return null;
  }
  const band = Math.min(Math.max(row.ageBand, 0), bars.length - 1);
  return (
    <span
      className={barLooks[band]}
      title={`In progress ${String(row.age)} working days${row.stuck ? ", stuck" : ""}`}
    >
      {bars[band]} {row.age}d
    </span>
  );
}

function Carried({ row }: { readonly row: RowOutput }): ReactElement | null {
  return row.carried > 0 ? (
    <span
      className="text-warning tabular-nums"
      title={`Carried through ${String(row.carried)} past sprints`}
    >
      ⟲{row.carried}
    </span>
  ) : null;
}

function Quiet({ row }: { readonly row: RowOutput }): ReactElement | null {
  if (row.quiet === null || row.quiet < 2 || row.age === null) {
    return null;
  }
  return <span className={row.quiet >= quietFrom ? "text-warning" : ""}>quiet {row.quiet}d</span>;
}

function Blocked({ row }: { readonly row: RowOutput }): ReactElement | null {
  return row.blocked ? <Badge variant="destructive">Blocked</Badge> : null;
}

function Untouched({ row }: { readonly row: RowOutput }): ReactElement | null {
  return row.untouched ? <Badge variant="warning">untouched</Badge> : null;
}

export { AgeBar, Blocked, Carried, Quiet, Untouched };
