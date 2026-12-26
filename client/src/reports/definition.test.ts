import { describe, expect, it } from "vitest";
import type { CategoryGroup } from "../lib/types";
import { change, filterOf, presetFor, sameDefinition, ticksOf } from "./definition";
import type { Definition, RegisterFilter, ReportShape } from "./types";

const SHAPES: ReportShape[] = [
  { measure: "spend", by: "month", split: null, views: ["bars", "line", "table"] },
  { measure: "spend", by: "month", split: "group", views: ["stacked", "line", "table"] },
  { measure: "spend", by: "category", split: null, views: ["bars", "table"] },
  { measure: "spend", by: "day", split: null, views: ["calendar", "table"] },
  { measure: "balance", by: "month", split: null, views: ["line", "number", "table"] },
  { measure: "balance", by: "month", split: "account", views: ["line", "table"] },
];

function definition(over: Partial<Definition> = {}): Definition {
  return {
    schema_version: 1,
    kind: "report",
    measure: "spend",
    by: "month",
    split: "group",
    range: { preset: "latest_12" },
    currency: "split",
    view: "stacked",
    filters: { accounts: null, categories: null, payees: null, cleared: null },
    ...over,
  };
}

const group = (id: string, ...ids: string[]) =>
  ({ id, name: id, categories: ids.map((one) => ({ id: one, name: one })) }) as unknown as CategoryGroup;
const GROUPS = [group("bills", "rent", "water"), group("fun", "books", "films")];

describe("changing one setting", () => {
  it("keeps the setting just changed and moves the ones that no longer go with it", () => {
    // By category there is no split and nothing to stack.
    expect(change(SHAPES, definition(), { by: "category" })).toEqual(
      definition({ by: "category", split: null, view: "bars" }),
    );
    // A balance has no categories: the shape and the kind of chart both give way.
    const balance = change(SHAPES, definition({ by: "category", split: null, view: "bars" }), { measure: "balance" });
    expect([balance.by, balance.split, balance.view]).toEqual(["month", null, "line"]);
  });

  it("leaves alone what still fits", () => {
    expect(change(SHAPES, definition({ view: "table" }), { split: null }).view).toBe("table");
  });

  it("drops the filters a balance cannot have, and keeps its accounts", () => {
    const was = definition({
      filters: { accounts: ["a"], categories: { groups: ["bills"], ids: [], uncategorised: false }, payees: ["Shop"], cleared: "cleared" },
    });
    expect(change(SHAPES, was, { measure: "balance" }).filters).toEqual({
      accounts: ["a"],
      categories: null,
      payees: null,
      cleared: null,
    });
  });

  it("shortens dates too long to draw day by day, and only those", () => {
    const day = { by: "day" } as const;
    expect(change(SHAPES, definition({ range: { preset: "all" } }), day).range).toEqual({ preset: "latest_6" });
    const three = { since: "2023-01-01", until: "2025-12-31" };
    expect(change(SHAPES, definition({ range: three }), day).range).toEqual({ preset: "latest_6" });
    const one = { since: "2025-01-01", until: "2025-12-31" };
    expect(change(SHAPES, definition({ range: one }), day).range).toEqual(one);
    expect(change(SHAPES, definition({ range: three }), { by: "category" }).range).toEqual(three);
  });
});

describe("whether a report was changed", () => {
  it("reads the settings, not the order of their keys", () => {
    const { measure, ...rest } = definition();
    expect(sameDefinition(definition(), { ...rest, measure })).toBe(true);
    expect(sameDefinition(definition(), definition({ view: "line" }))).toBe(false);
  });
});

describe("the category filter", () => {
  it("keeps a group ticked whole as the group, so next month's category is in it", () => {
    expect(filterOf(["rent", "water", "films"], false, GROUPS)).toEqual({
      groups: ["bills"],
      ids: ["films"],
      uncategorised: false,
    });
  });

  it("is no filter at all once everything is ticked", () => {
    expect(filterOf(null, true, GROUPS)).toBeNull();
    // Everything but the rows with no category is a filter.
    expect(filterOf(null, false, GROUPS)).toEqual({ groups: ["bills", "fun"], ids: [], uncategorised: false });
  });

  it("comes back as the same ticks", () => {
    const filter = filterOf(["rent", "water", "films"], true, GROUPS);
    const ticks = ticksOf(filter, GROUPS);
    expect(new Set(ticks.ids)).toEqual(new Set(["rent", "water", "films"]));
    expect(ticks.uncategorised).toBe(true);
    expect(filterOf(ticks.ids, ticks.uncategorised, GROUPS)).toEqual(filter);
  });
});

describe("the way to Transactions", () => {
  const filter = (over: Partial<RegisterFilter> = {}): RegisterFilter => ({
    since: "2026-01-01",
    until: "2026-01-31",
    accounts: ["visa"],
    categories: ["rent"],
    uncategorised: true,
    payees: null,
    cleared: "uncleared",
    currencies: ["GBP"],
    ...over,
  });

  it("carries every filter the figure had", () => {
    expect(presetFor(filter())).toEqual({
      accounts: ["visa"],
      range: { since: "2026-01-01", until: "2026-01-31" },
      categories: ["rent"],
      backlog: true,
      currencies: ["GBP"],
      cleared: "uncleared",
      search: "",
    });
  });

  it("searches for the payees as phrases, and not for more than a person can read", () => {
    expect(presetFor(filter({ payees: ["Corner shop", 'The "Old" Mill'] })).search).toBe('"Corner shop" OR "The  Old  Mill"');
    expect(presetFor(filter({ payees: Array.from({ length: 21 }, (_, at) => `P${at}`) })).search).toBe("");
  });
});
