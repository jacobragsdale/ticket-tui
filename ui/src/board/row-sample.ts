/* A work item's row for the board's tests: every field at a plain value, any of them set by the test. */

import type { RowOutput } from "#api/client.ts";

function rowOf(fields: Partial<RowOutput> & Pick<RowOutput, "id">): RowOutput {
  return {
    age: null,
    ageBand: 0,
    area: String.raw`Ledger\Payments`,
    assignee: null,
    blocked: false,
    carried: 0,
    category: "Proposed",
    changedAt: "2026-11-20T12:00:00Z",
    childrenDone: 0,
    childrenTotal: 0,
    code: "none",
    createdAt: "2026-11-01T12:00:00Z",
    detailsRev: 0,
    iteration: String.raw`Ledger\Sprint 24`,
    moved: null,
    parent: null,
    priority: null,
    pullRequests: [],
    quiet: null,
    remaining: null,
    rev: 1,
    state: "To Do",
    stuck: false,
    tags: [],
    title: `Item ${String(fields.id)}`,
    type: "Task",
    untouched: false,
    url: `https://dev.azure.com/team/Ledger/_workitems/edit/${String(fields.id)}`,
    ...fields,
  };
}

export { rowOf };
