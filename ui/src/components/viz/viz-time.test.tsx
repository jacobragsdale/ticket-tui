/* The charts over time and buckets, each drawn on sample data, in a router so its marks can be links: its accessible name says what it shows with
 * its numbers, its marks carry their values in titles, and a mark given a target is a link to it. Written with
 * @basis/ui/testing, so it runs in Chromium and in a Node DOM. */

import { expectAccessible, renderApp, screen } from "@basis/ui/testing";
import { createRootRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { describe, expect, it } from "vite-plus/test";

import { DayStrip } from "#components/viz/day-strip.tsx";
import { Histogram } from "#components/viz/histogram.tsx";
import { LineChart } from "#components/viz/line-chart.tsx";
import { StackedArea } from "#components/viz/stacked-area.tsx";

/** Draws `element` as the page of a one-route app, and waits for it. */
async function draw(element: ReactElement, ready: string): Promise<void> {
  renderApp(
    createRootRoute({
      component: () => (
        <main>
          <h1>Chart</h1>
          {element}
        </main>
      ),
    }),
    "/",
  );
  await screen.findAllByTitle(ready);
}

function items(query: string) {
  return { link: { search: { query }, to: "/items" as const } };
}

function titles(): readonly string[] {
  return [...document.querySelectorAll("[title]")].map(
    (element) => element.getAttribute("title") ?? "",
  );
}

describe("LineChart", () => {
  it("names each series from first to last, the ideal line and today", async () => {
    const days = ["2026-11-23", "2026-11-24", "2026-11-25"];
    await draw(
      <LineChart
        className="h-48"
        label="Sprint 24 burn-up"
        today="2026-11-25"
        ideal={{
          from: { date: days[0] ?? "", value: 0 },
          label: "Ideal",
          to: { date: "2026-12-04", value: 66 },
        }}
        series={[
          { key: "s", label: "Scope", points: days.map((date) => ({ date, value: 66 })) },
          {
            key: "d",
            label: "Done",
            points: days.map((date, index) => ({
              date,
              target: items(`done:${date}`),
              value: index * 4,
            })),
          },
        ]}
      />,
      "Done, 25 Nov: 8",
    );
    expect(
      screen.getByRole("group", {
        name: "Sprint 24 burn-up; Scope from 66 on 23 Nov to 66 on 25 Nov; Done from 0 on 23 Nov to 8 on 25 Nov; Ideal from 0 to 66; today is 25 Nov",
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /^Done, \d+ Nov: \d+$/u })).toHaveLength(3);
    expect(titles()).toContain("Scope, 24 Nov: 66");
    await expectAccessible();
  });
});

describe("StackedArea", () => {
  it("gives each day's bands in its title", async () => {
    await draw(
      <StackedArea
        className="h-48"
        label="Cumulative flow"
        dates={["2026-11-23", "2026-11-24"]}
        series={[
          { key: "x", label: "Done", tone: "success", values: [0, 3] },
          { key: "t", label: "To do", tone: "neutral", values: [9, 6] },
        ]}
        targets={[items("a"), items("b")]}
      />,
      "24 Nov: To do 6, Done 3",
    );
    expect(
      screen.getByRole("group", {
        name: "Cumulative flow: 23 Nov: To do 9, Done 0; 24 Nov: To do 6, Done 3",
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(2);
    await expectAccessible();
  });
});

describe("Histogram", () => {
  it("labels the open-ended last bucket and its markers", async () => {
    await draw(
      <Histogram
        className="h-40"
        label="Open items by age"
        bucketUnit="d"
        unit="items"
        markers={[{ label: "P85", value: 3 }]}
        target={(from, to) => items(`age:${String(from)}..${String(to ?? "")}`)}
        buckets={[0, 1, 2, 3, 4].map((bucket) => ({ bucket, count: 5 - bucket }))}
      />,
      "4+ d: 1 items",
    );
    expect(
      screen.getByRole("group", {
        name: "Open items by age; 0 d: 5 items, 1 d: 4 items, 2 d: 3 items, 3 d: 2 items, 4+ d: 1 items; P85 at 3 d",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "4+ d: 1 items" }).getAttribute("href")).toBe(
      "/items?query=age%3A4..",
    );
    expect(titles()).toContain("P85: 3 d");
    await expectAccessible();
  });
});

describe("DayStrip", () => {
  it("has a cell per day, each titled with its count", async () => {
    await draw(
      <DayStrip
        label="Activity on 73001"
        from="2026-11-23"
        to="2026-11-29"
        days={[
          { count: 3, date: "2026-11-24" },
          { count: 1, date: "2026-11-25" },
        ]}
      />,
      "Tue 24 Nov: 3 events",
    );
    expect(
      screen.getByRole("img", {
        name: "Activity on 73001, 23 Nov to 29 Nov: 4 events on 2 days (Tue 24 Nov 3, Wed 25 Nov 1)",
      }),
    ).toBeTruthy();
    expect(titles().filter((title) => / Nov: /u.test(title))).toHaveLength(7);
    expect(titles()).toContain("Wed 25 Nov: 1 event");
  });
});
