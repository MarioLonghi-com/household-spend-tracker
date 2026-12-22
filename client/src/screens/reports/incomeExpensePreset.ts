/**
 * The settings Income vs Expense can be opened with.
 *
 * Apart from the report itself because the Reports index offers them, and the
 * index should not have to fetch the report to draw a card about it.
 */

import { monthsBack, type Range } from "../../components/DateRange";

/**
 * The toggle's value for "All, in {base}": every currency, converted (#396).
 *
 * Not a currency code -- a code is three capital letters -- so it can never
 * collide with one, and it travels to the server as `in_base=true`.
 */
export const ALL_IN_BASE = "all";

/**
 * Settings a preset opens the report with, from a card on the Reports index.
 *
 * Only the starting state: once open, the report is the report, and every
 * control on it works as ever.
 */
export type IncomeExpensePreset = { range: Range; currency: string | null };

/**
 * The latest `months` **closed** months: the month in progress left out.
 *
 * A month is closed once its last day has passed, so whatever today is, the
 * current month is still open and the window ends with last month. What the
 * "Latest 12 months" card asks for: a year of whole months, none half-counted.
 */
export function closedMonths(months: number, today = new Date()): Range {
  return monthsBack(months, new Date(today.getFullYear(), today.getMonth() - 1, 1));
}

/** The "Latest 12 months" view: closed months, every currency in the base (#396 §8). */
export function latestTwelve(today = new Date()): IncomeExpensePreset {
  return { range: closedMonths(12, today), currency: ALL_IN_BASE };
}
