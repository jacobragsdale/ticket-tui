/* Each chart drawn on sample data, in a router so its marks can be links: its accessible name says what it shows with
 * its numbers, its marks carry their values in titles, and a mark given a target is a link to it. Written with
 * @basis/ui/testing, so it runs in Chromium and in a Node DOM. */

import { Num } from "@basis/ui";
import { expectAccessible, renderApp, screen } from "@basis/ui/testing";
import { createRootRoute } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { describe, expect, it } from "vite-plus/test";

import { BarList } from "#components/viz/bar-list.tsx";
import { ColumnChart } from "#components/viz/column-chart.tsx";
import { Legend } from "#components/viz/legend.tsx";
import { Meter } from "#components/viz/meter.tsx";
import { SegmentBar } from "#components/viz/segment-bar.tsx";
import { Stat } from "#components/viz/stat.tsx";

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

const states = [
  { key: "todo", label: "To do", tone: "neutral", value: 31 },
  { key: "doing", label: "Doing", tone: "info", value: 10 },
  { key: "review", label: "In review", tone: "chart-7", value: 0 },
  { key: "done", label: "Done", tone: "success", value: 16 },
] as const;

describe("SegmentBar", () => {
  it("names its parts and opens each one's rows", async () => {
    await draw(
      <SegmentBar
        label="Sprint 24 by state"
        segments={states.map((state) => ({ ...state, target: items(`state:${state.key}`) }))}
      />,
      "To do: 31",
    );
    const bar = screen.getByRole("group", {
      name: "Sprint 24 by state: To do 31, Doing 10, Done 16, 57 in all",
    });
    expect(bar).toBeTruthy();
    // Three segments drawn (In review is zero), and four legend entries.
    expect(screen.getAllByRole("link", { name: /^(?:To do|Doing|Done): \d+$/u })).toHaveLength(3);
    expect(screen.getByRole("link", { name: "To do: 31" }).getAttribute("href")).toBe(
      "/items?query=state%3Atodo",
    );
    expect(screen.getByRole("link", { name: "In review 0" })).toBeTruthy();
    await expectAccessible();
  });

  it("is a picture when nothing is a target", async () => {
    await draw(<SegmentBar size="xs" label="Children" segments={states} />, "Done: 16");
    expect(screen.getByRole("img", { name: /^Children: To do 31/u })).toBeTruthy();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });
});

describe("Meter", () => {
  it("shows a value past its limit and says by how much", async () => {
    await draw(
      <Meter label="Avery Chen, remaining" value={43} limit={36} unit="h" />,
      "Avery Chen, remaining: 43 / 36 h, 7 h over",
    );
    expect(
      screen.getByRole("meter", { name: "Avery Chen, remaining: 43 / 36 h, 7 h over" }),
    ).toBeTruthy();
    await expectAccessible();
  });

  it("is a link when given one, with its mark in its name", async () => {
    await draw(
      <Meter
        label="Sprint 24, working days"
        value={4}
        limit={10}
        mark={{ label: "Today", value: 4 }}
        target={{ link: { to: "/sprint" } }}
      />,
      "Today: 4",
    );
    const link = screen.getByRole("link", {
      name: /^Sprint 24, working days: 4 \/ 10; Today at 4$/u,
    });
    expect(link.getAttribute("href")).toBe("/sprint");
  });
});

describe("BarList", () => {
  it("lists each row with its value, rows with targets as links", async () => {
    await draw(
      <BarList
        label="Open items by area"
        rows={[
          { key: "p", label: "Payments", target: items("area:Payments"), value: 42 },
          { key: "l", label: "Platform", value: 17 },
        ]}
      />,
      "Platform: 17",
    );
    expect(
      screen.getByRole("list", { name: "Open items by area: Payments 42, Platform 17" }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Payments: 42" }).getAttribute("href")).toBe(
      "/items?query=area%3APayments",
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    await expectAccessible();
  });
});

describe("ColumnChart", () => {
  it("draws a column per category with its reference line", async () => {
    const days = ["23", "24", "25"];
    await draw(
      <ColumnChart
        className="h-40"
        label="Hours per day"
        unit="h"
        series={[{ key: "h", label: "Hours" }]}
        reference={{ label: "8 h day", value: 8 }}
        columns={days.map((day, index) => ({
          key: day,
          label: day,
          target: items(`day:${day}`),
          values: [[6, 9, 7][index] ?? 0],
        }))}
      />,
      "23: 6 h",
    );
    expect(
      screen.getByRole("group", { name: "Hours per day: 23: 6 h; 24: 9 h; 25: 7 h; 8 h day 8 h" }),
    ).toBeTruthy();
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(titles()).toContain("8 h day: 8 h");
    await expectAccessible();
  });

  it("stacks two series and keys them in a legend", async () => {
    await draw(
      <ColumnChart
        className="h-40"
        label="Per week"
        stacked
        series={[
          { key: "d", label: "Done" },
          { key: "a", label: "Added" },
        ]}
        columns={[{ key: "w1", label: "W47", values: [5, 2] }]}
      />,
      "W47: Done 5, Added 2",
    );
    expect(screen.getByRole("img", { name: "Per week: W47: Done 5, Added 2" })).toBeTruthy();
  });
});

describe("Stat and Legend", () => {
  it("makes the whole tile one link named by its text", async () => {
    await draw(
      <>
        <Stat
          label="In progress"
          value={<Num value={10} decimals={0} />}
          sub="3 past the limit"
          tone="warning"
          target={items("state:doing")}
          title="Open the 10 items in progress"
        />
        <Legend items={[{ key: "a", label: "Done", tone: "success", value: 4 }]} />
      </>,
      "Open the 10 items in progress",
    );
    const link = screen.getByRole("link", { name: /In progress\s*10\s*3 past the limit/u });
    expect(link.getAttribute("href")).toBe("/items?query=state%3Adoing");
    expect(titles()).toContain("Done: 4");
    await expectAccessible();
  });
});
