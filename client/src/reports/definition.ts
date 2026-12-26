/**
 * Editing a report's definition without ever holding one the server refuses.
 *
 * The catalogue lists every combination the server answers. A person changes
 * one setting at a time, and what no longer goes with it gives way: the
 * setting just changed is kept, and the rest move as little as they can.
 */

import type { CategoryGroup } from "../lib/types";
import type { Selection } from "../components/GroupedPicker";
import type { RegisterPreset } from "../screens/Register";
import type { CategoryFilter, Definition, Dimension, RegisterFilter, ReportShape, Split } from "./types";

/** The dates a day-by-day report opens on: "all" would be a cell per day for years. */
const BY_DAY = { preset: "latest_6" } as const;

export function sameDefinition(a: Definition, b: Definition): boolean {
  return JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
}

/** Keys in one order, at every depth. */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, one]) => [key, ordered(one)]),
  );
}

/** What this measure can be shown for each of, in the catalogue's order. */
export function dimensionsFor(shapes: ReportShape[], measure: string): Dimension[] {
  return [...new Set(shapes.filter((one) => one.measure === measure).map((one) => one.by))];
}

export function splitsFor(shapes: ReportShape[], measure: string, by: string): (Split | null)[] {
  return shapes.filter((one) => one.measure === measure && one.by === by).map((one) => one.split);
}

export function shapeOf(shapes: ReportShape[], d: Pick<Definition, "measure" | "by" | "split">): ReportShape | undefined {
  return shapes.find((one) => one.measure === d.measure && one.by === d.by && one.split === d.split);
}

function daysIn(range: Definition["range"]): number {
  if ("preset" in range) return range.preset === "all" ? Infinity : 0;
  return (Date.parse(range.until) - Date.parse(range.since)) / 86_400_000 + 1;
}

/** The definition after one change, with what no longer fits it moved along. */
export function change(
  shapes: ReportShape[],
  was: Definition,
  next: Partial<Definition>,
  maxDays = 731,
): Definition {
  const d: Definition = { ...was, ...next };
  const by = dimensionsFor(shapes, d.measure);
  if (!by.includes(d.by)) d.by = by[0];
  const splits = splitsFor(shapes, d.measure, d.by);
  if (!splits.includes(d.split)) d.split = splits[0] ?? null;
  const views = shapeOf(shapes, d)?.views ?? [];
  if (!views.includes(d.view)) d.view = views[0];
  if (d.by === "day" && daysIn(d.range) > maxDays) d.range = BY_DAY;
  if (d.measure === "balance") {
    // A balance is every row that ever touched the account.
    d.filters = { ...d.filters, categories: null, payees: null, cleared: null };
  }
  return d;
}

/** The picker's ticks for a category filter; `null` is everything. */
export function ticksOf(filter: CategoryFilter | null, groups: CategoryGroup[]): { ids: Selection; uncategorised: boolean } {
  if (filter === null) return { ids: null, uncategorised: true };
  const chosen = new Set(filter.ids);
  for (const group of groups)
    if (filter.groups.includes(group.id)) for (const one of group.categories) chosen.add(one.id);
  const every = groups.flatMap((group) => group.categories.map((one) => one.id));
  const all = every.length > 0 && every.every((id) => chosen.has(id));
  return { ids: all ? null : [...chosen], uncategorised: filter.uncategorised };
}

/**
 * A category filter for the picker's ticks. A group ticked whole is kept as the
 * group, so a category added to it next month is in the report as well.
 */
export function filterOf(ids: Selection, uncategorised: boolean, groups: CategoryGroup[]): CategoryFilter | null {
  if (ids === null && uncategorised) return null;
  const chosen = new Set(ids ?? groups.flatMap((group) => group.categories.map((one) => one.id)));
  const whole = groups.filter(
    (group) => group.categories.length > 0 && group.categories.every((one) => chosen.has(one.id)),
  );
  for (const group of whole) for (const one of group.categories) chosen.delete(one.id);
  return {
    groups: whole.map((group) => group.id).sort(),
    ids: [...chosen].sort(),
    uncategorised,
  };
}

/** More payees than this is not a search anybody could read. */
const MOST_PAYEES = 20;

/**
 * Transactions, filtered the way a figure was. There is no payee filter there,
 * so payees go in the search box, as phrases with OR between them.
 */
export function presetFor(filter: RegisterFilter): RegisterPreset {
  const names = (filter.payees ?? []).map((name) => `"${name.replaceAll('"', " ").trim()}"`);
  return {
    accounts: filter.accounts ?? undefined,
    range: { since: filter.since, until: filter.until },
    categories: filter.categories,
    backlog: filter.uncategorised,
    currencies: filter.currencies,
    cleared: filter.cleared ?? undefined,
    search: names.length <= MOST_PAYEES ? names.join(" OR ") : "",
  };
}
