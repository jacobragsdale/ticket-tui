/* A person's work by stage, as their page lists it and its peek panel walks it: the four workflow columns in order,
 * empty ones left out. */

import type { RowOutput } from "#api/client.ts";
import { columnOf, workflow } from "#board/rows.ts";

/** Their rows by workflow column, in the columns' order, empty columns left out. */
function stagesOf(rows: readonly RowOutput[]): readonly {
  readonly key: string;
  readonly title: string;
  readonly rows: readonly RowOutput[];
}[] {
  return workflow.flatMap((column) => {
    const members = rows.filter((row) => columnOf(row) === column.id);
    return members.length === 0 ? [] : [{ key: column.id, rows: members, title: column.title }];
  });
}

/** The order the peek panel walks their rows in: by stage, as the list shows them. */
function stageOrder(rows: readonly RowOutput[]): readonly number[] {
  return stagesOf(rows).flatMap((stage) => stage.rows.map((row) => row.id));
}

export { stageOrder, stagesOf };
