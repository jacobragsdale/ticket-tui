/* A snapshot for the team pages' tests: a roster of two, Sprint 24 current with Sprint 23 before it and Sprint 25 and
 * 26 after, every other field at a plain value, any of them set by the test. */

import type { SnapshotOutput } from "#api/client.ts";

const sprint = (name: string): string => `Ledger\\${name}`;

function snapshotOf(fields: Partial<SnapshotOutput>): SnapshotOutput {
  return {
    ageHistory: { finished: 0, percentiles: null },
    areas: [],
    iterations: [
      { bucket: "backlog", finish: null, name: "Ledger", path: "Ledger", start: null },
      {
        bucket: "past",
        finish: null,
        name: "Sprint 23",
        path: sprint("Sprint 23"),
        start: "2026-11-09",
      },
      {
        bucket: "current",
        finish: null,
        name: "Sprint 24",
        path: sprint("Sprint 24"),
        start: "2026-11-23",
      },
      {
        bucket: "future",
        finish: null,
        name: "Sprint 25",
        path: sprint("Sprint 25"),
        start: "2026-12-07",
      },
      {
        bucket: "future",
        finish: null,
        name: "Sprint 26",
        path: sprint("Sprint 26"),
        start: "2026-12-21",
      },
    ],
    me: "Avery Chen",
    organization: "team",
    people: ["Avery Chen", "Blake Okoro"],
    project: "Ledger",
    roster: ["Avery Chen", "Blake Okoro"],
    rows: [],
    seq: 1,
    settings: { blockedTag: "Blocked", landing: "today", staleDays: 14, wipLimit: 2 },
    states: [],
    sync: { lastSyncedAt: null, message: null, state: "idle" },
    tags: [],
    ...fields,
  };
}

export { snapshotOf, sprint };
