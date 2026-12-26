// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DayCalendar, shadeOf, shadesFor } from "./DayCalendar";
import { addValues, axisFor, COLOURS, slotsFor } from "./scale";
import { linePath } from "./TimePlot";

afterEach(cleanup);

describe("the value axis", () => {
  it("has room for the highest and the lowest value", () => {
    const { marks, top, bottom } = axisFor(-1_300, 2_600);
    expect(marks).toEqual([-2_000, -1_000, 0, 1_000, 2_000, 3_000]);
    expect([bottom, top]).toEqual([-2_000, 3_000]);
  });
});

describe("the colours", () => {
  it("give a series the same colour in every currency's panel", () => {
    const [eur, gbp] = slotsFor([["food", "rent"], ["travel", "rent"]]);
    expect(eur.get("rent")).toBe(gbp.get("rent"));
    expect(new Set([eur.get("food"), eur.get("rent"), gbp.get("travel")]).size).toBe(3);
  });

  it("run out rather than repeat: past the last one a series has none", () => {
    const keys = Array.from({ length: COLOURS + 2 }, (_, at) => `s${at}`);
    const [only] = slotsFor([keys]);
    expect(only.get("s0")).toBe(1);
    expect(only.get(`s${COLOURS}`)).toBeUndefined();
  });
});

describe("values with gaps", () => {
  it("add up without turning an unknown into a nought", () => {
    expect(addValues([[1, null, null], [2, 5, null]])).toEqual([3, 5, null]);
  });

  it("break the line instead of drawing through the gap", () => {
    const path = linePath([1, 2, null, 4, 5], (at) => at, (value) => value);
    expect(path.match(/M/g)).toHaveLength(2);
  });
});

describe("the spend calendar", () => {
  it("sorts the days into shades by round amounts", () => {
    const cuts = shadesFor([500, 1_200, 2_300, 4_000, 9_000, 60_000]);
    expect(cuts).toEqual([2_000, 5_000, 50_000]);
    expect([0, 500, 2_000, 2_300, 9_000, 60_000].map((one) => shadeOf(one, cuts))).toEqual([0, 1, 1, 2, 3, 4]);
    expect(shadesFor([])).toEqual([]);
  });

  const day = (iso: string, value: number) => ({ day: iso, value, spoken: `${iso} spent` });

  it("draws every day of each month, and only a day with spending can be pressed", () => {
    const picked = vi.fn();
    render(
      <DayCalendar
        name="Spend calendar"
        months={["2026-02", "2026-03"]}
        days={[day("2026-02-10", 900), day("2026-03-12", 4_000), day("2026-03-31", 100)]}
        cuts={[1_000]}
        onPick={picked}
      />,
    );
    // 28 days and 31, with the 29th to the 31st of February left out.
    expect(document.querySelectorAll(".calendar-cell")).toHaveLength(59);
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "2026-03-12 spent" }).className).toContain("shade-2");
    fireEvent.click(screen.getByRole("button", { name: "2026-03-12 spent" }));
    expect(picked).toHaveBeenCalledWith("2026-03-12");
  });

  it("is one stop for the Tab key, and the arrows go between the days", () => {
    render(
      <DayCalendar
        name="Spend calendar"
        months={["2026-02", "2026-03"]}
        days={[day("2026-02-10", 900), day("2026-02-11", 900), day("2026-03-12", 4_000)]}
        cuts={[]}
        onPick={() => {}}
      />,
    );
    const stops = () => screen.getAllByRole("button").filter((one) => one.tabIndex === 0);
    expect(stops()).toHaveLength(1);
    stops()[0].focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "2026-02-11 spent" }));
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "2026-02-10 spent" }));
    expect(stops()).toEqual([document.activeElement]);
  });
});
