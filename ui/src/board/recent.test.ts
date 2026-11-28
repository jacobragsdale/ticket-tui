/* Recent: newest first, each once, at most twelve kept, written to localStorage. */

import { expect, it } from "vite-plus/test";

import { noteRecent } from "#board/recent.ts";

it("keeps the items opened lately, newest first and each once", () => {
  for (const id of [1, 2, 3, 2, ...Array.from({ length: 12 }, (_, index) => 100 + index), 3]) {
    noteRecent(id);
  }
  const stored: unknown = JSON.parse(globalThis.localStorage.getItem("ticket-tui.recent") ?? "[]");
  expect(stored).toStrictEqual([3, 111, 110, 109, 108, 107, 106, 105, 104, 103, 102, 101]);
});
