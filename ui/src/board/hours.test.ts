/* What the Hours page and Today make of a day of hours: how a team cell reads, a week's rows and totals, the request
 * for a week, and the weeks either side. */

import { describe, expect, test } from "vite-plus/test";

import type { DayHoursOutput } from "#api/client.ts";
import {
  cellStatus,
  dayBefore,
  dayLabel,
  hoursParams,
  mondayOf,
  taskHours,
  tasksOf,
  totalsOf,
  weekAfter,
} from "#board/hours.ts";
import { validateHoursSearch } from "#board/page-search.ts";

function dayOf(fields: Partial<DayHoursOutput> & Pick<DayHoursOutput, "date">): DayHoursOutput {
  return {
    entries: [],
    known: true,
    logged: 0,
    off: false,
    proposed: [],
    required: 8,
    ...fields,
  };
}

const today = "2026-11-25";

describe("cellStatus", () => {
  test("a full day is full, whenever it is", () => {
    expect(cellStatus(dayOf({ date: "2026-11-24", logged: 8 }), today)).toBe("full");
    expect(cellStatus(dayOf({ date: today, logged: 8 }), today)).toBe("full");
  });

  test("a day gone by is red with nothing logged, amber with too little", () => {
    expect(cellStatus(dayOf({ date: "2026-11-24" }), today)).toBe("missing");
    expect(cellStatus(dayOf({ date: "2026-11-24", logged: 5 }), today)).toBe("short");
  });

  test("today and later are never red: nothing is not due yet, some is short", () => {
    expect(cellStatus(dayOf({ date: today }), today)).toBe("none");
    expect(cellStatus(dayOf({ date: "2026-11-26" }), today)).toBe("none");
    expect(cellStatus(dayOf({ date: today, logged: 3 }), today)).toBe("short");
  });

  test("time off requires nothing and reads off; a weekend reads as nothing due", () => {
    expect(cellStatus(dayOf({ date: "2026-11-24", off: true, required: 0 }), today)).toBe("off");
    expect(cellStatus(dayOf({ date: "2026-11-22", required: 0 }), today)).toBe("none");
  });

  test("hours the time system cannot list are proposed, never missing", () => {
    expect(cellStatus(dayOf({ date: "2026-11-24", known: false }), today)).toBe("proposed");
  });
});

describe("a week's rows and totals", () => {
  const days = [
    dayOf({
      date: "2026-11-23",
      entries: [
        { hours: 4, id: "1", task: 30 },
        { hours: 2, id: "2", task: 10 },
        { hours: 2, id: "3", task: 10 },
      ],
      logged: 8,
    }),
    dayOf({
      date: "2026-11-24",
      entries: [{ hours: 8, id: "4", task: 99 }],
      logged: 8,
    }),
    dayOf({
      date: today,
      logged: 0,
      proposed: [
        { hours: 5, task: 20 },
        { hours: 3, task: 10 },
      ],
    }),
    dayOf({ date: "2026-11-26" }),
  ];

  test("lists every task logged or proposed by id, the time-off task last", () => {
    expect(tasksOf(days, 99)).toEqual([10, 20, 30, 99]);
    expect(tasksOf(days, null)).toEqual([10, 20, 30, 99]);
    expect(tasksOf(days, 10)).toEqual([20, 30, 99, 10]);
  });

  test("adds a task's entries on a day, and finds its proposal", () => {
    expect(taskHours(days[0] ?? dayOf({ date: "" }), 10)).toEqual({
      logged: 4,
      proposed: undefined,
    });
    expect(taskHours(days[2] ?? dayOf({ date: "" }), 20)).toEqual({ logged: 0, proposed: 5 });
  });

  test("totals the days, counting what is required only before the day given", () => {
    expect(totalsOf(days)).toEqual({ logged: 16, proposed: 8, required: 32 });
    expect(totalsOf(days, today)).toEqual({ logged: 16, proposed: 8, required: 16 });
  });

  test("finds the working day before a day among those shown", () => {
    expect(dayBefore(days, today)?.date).toBe("2026-11-24");
    expect(dayBefore(days, "2026-11-23")).toBeUndefined();
  });
});

describe("weeks", () => {
  test("names a day by its weekday and date", () => {
    expect(dayLabel("2026-11-24")).toBe("Tue 24");
  });

  test("finds a week's Monday and the Mondays either side", () => {
    expect(mondayOf("2026-11-27")).toBe("2026-11-23");
    expect(mondayOf("2026-11-23")).toBe("2026-11-23");
    expect(mondayOf("2026-11-29")).toBe("2026-11-23");
    expect(weekAfter("2026-11-23", -1)).toBe("2026-11-16");
    expect(weekAfter("2026-11-30", 1)).toBe("2026-12-07");
  });

  test("asks for this week by range, and another week Monday to Friday", () => {
    expect(hoursParams("me", "week")).toEqual({ person: "me", range: "week" });
    expect(hoursParams("me", "week", "2026-11-16")).toEqual({
      from: "2026-11-16",
      person: "me",
      to: "2026-11-20",
    });
  });

  test("keeps a Monday in the address and drops anything else", () => {
    expect(validateHoursSearch({ from: "2026-11-16", tab: "team" })).toEqual({
      from: "2026-11-16",
      tab: "team",
    });
    expect(validateHoursSearch({ from: "2026-11-17" })).toEqual({
      from: undefined,
      tab: undefined,
    });
    expect(validateHoursSearch({ from: "2026-13-40" })).toEqual({
      from: undefined,
      tab: undefined,
    });
    expect(validateHoursSearch({ from: 3 })).toEqual({ from: undefined, tab: undefined });
  });
});
