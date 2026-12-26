/**
 * The report builder's words: every key the server's catalogue holds, as a
 * person reads it. Getters and functions rather than constants, so each is
 * read in the language on screen.
 */

import { plural, t } from "@lingui/core/macro";
import { categoryName } from "../lib/labels";
import { formatDate, monthLabel } from "../lib/locale";
import type { ClearedState, Definition, Dimension, Measure, RangePreset, Split, View } from "./types";

export const MEASURE_WORDS: Record<Measure, string> = {
  get spend() { return t({ message: "Spending", comment: "Report builder, what a report shows: money that went out" }); },
  get income() { return t({ message: "Income", comment: "Report builder, what a report shows: money that came in" }); },
  get net() { return t({ message: "Income less spending", comment: "Report builder, what a report shows: the one minus the other" }); },
  get flow() { return t({ message: "Money in, out and net", comment: "Report builder, what a report shows: all three side by side" }); },
  get balance() { return t({ message: "Balance", comment: "Report builder, what a report shows: how much is in the accounts" }); },
};

export const DIMENSION_WORDS: Record<Dimension, string> = {
  get month() { return t({ message: "Month", comment: "Report builder: one bar or row for each month" }); },
  get category() { return t({ message: "Category", comment: "Report builder: one bar or row for each category. See GLOSSARY.md" }); },
  get group() { return t({ message: "Category group", comment: "Report builder: one bar or row for each group of categories. See GLOSSARY.md" }); },
  get payee() { return t({ message: "Payee", comment: "Report builder: one bar or row for each payee. See GLOSSARY.md" }); },
  get account() { return t({ message: "Account", comment: "Report builder: one bar or row for each account. See GLOSSARY.md" }); },
  get day() { return t({ message: "Day", comment: "Report builder: one square or row for each day" }); },
};

export function splitWord(split: Split | null): string {
  return split === null
    ? t({ message: "Nothing", comment: "Report builder, the choice under Split by: keep one figure for each month" })
    : DIMENSION_WORDS[split];
}

export const VIEW_WORDS: Record<View, string> = {
  get bars() { return t({ message: "Bars", comment: "Report builder, how a report is drawn: noun, a bar chart" }); },
  get stacked() { return t({ message: "Stacked bars", comment: "Report builder, how a report is drawn: a bar chart with the parts on top of each other" }); },
  get line() { return t({ message: "Lines", comment: "Report builder, how a report is drawn: noun, a line chart" }); },
  get number() { return t({ message: "One number", comment: "Report builder, how a report is drawn: a single large figure" }); },
  get count() { return t({ message: "Number of transactions", comment: "Report builder, how a report is drawn: how many there are, not what they come to" }); },
  get table() { return t({ message: "Table", comment: "Report builder, how a report is drawn, and the button that shows a chart's figures: noun" }); },
  get sparklines() { return t({ message: "A small line for each", comment: "Report builder, how a report is drawn: one small line chart per category or group" }); },
  get calendar() { return t({ message: "Calendar", comment: "Report builder, how a report is drawn: a square for each day, darker for more" }); },
};

export const RANGE_WORDS: Record<RangePreset, string> = {
  get latest_3() { return wholeMonths(3); },
  get latest_6() { return wholeMonths(6); },
  get latest_12() { return wholeMonths(12); },
  get latest_24() { return wholeMonths(24); },
  get this_year() { return t({ message: "This year", comment: "Label on the date range picker" }); },
  get last_year() { return t({ message: "Last year", comment: "Label on the date range picker" }); },
  get all() { return t({ message: "All dates", comment: "Label on the date range picker" }); },
};

function wholeMonths(count: number): string {
  return t({
    message: plural(count, { one: "Latest # whole month", other: "Latest # whole months" }),
    comment: "Report builder, which dates: the months before this one, which is still running",
  });
}

export const CLEARED_WORDS: Record<ClearedState, string> = {
  get uncleared() { return t({ message: "Uncleared", comment: "Report builder, only transactions in this state: not yet seen on a statement. See GLOSSARY.md" }); },
  get cleared() { return t({ message: "Cleared", comment: "Report builder, only transactions in this state: seen on a statement. See GLOSSARY.md" }); },
  get reconciled() { return t({ message: "Locked", comment: "Report builder, only transactions in this state: reconciled against a statement. See GLOSSARY.md" }); },
};

/** The names of the reports every household has, by their key. */
export const BUILT_IN_WORDS: Record<string, string> = {
  get "net-position"() { return t({ message: "Net position", comment: "Name of a built-in report: what all accounts come to, less what is owed" }); },
  get uncategorised() { return t({ message: "Uncategorised", comment: "Name of a built-in report: how many transactions have no category. See GLOSSARY.md" }); },
  get "cash-flow"() { return t({ message: "Cash flow", comment: "Name of a built-in report: money in, out and net, by month" }); },
  get "spending-by-category"() { return t({ message: "Spending by category", comment: "Name of a built-in report" }); },
  get "balance-over-time"() { return t({ message: "Balance over time", comment: "Name of a built-in report" }); },
  get "category-mix"() { return t({ message: "Category mix over time", comment: "Name of a built-in report: spending by month, split into category groups" }); },
  get "spending-by-payee"() { return t({ message: "Spending by payee", comment: "Name of a built-in report" }); },
  get "group-trends"() { return t({ message: "Which group moved", comment: "Name of a built-in report: a small line for each category group, to see which changed" }); },
  get "spend-calendar"() { return t({ message: "Spend calendar", comment: "Name of a built-in report: a square for each day, darker for more spent" }); },
};

/** What a tile or a report is called: a built-in's words, or its saved name. */
export function reportName(reference: string | null, name: string | null | undefined): string {
  if (name) return name;
  const key = reference?.startsWith("builtin:") ? reference.slice("builtin:".length) : "";
  return BUILT_IN_WORDS[key] ?? t({ message: "Report", comment: "Name shown for a report that has none yet: noun" });
}

/** A definition in a line: "Spending · Month · Category group · Latest 12 whole months". */
export function definitionLine(d: Definition): string {
  return [
    MEASURE_WORDS[d.measure],
    DIMENSION_WORDS[d.by],
    ...(d.split ? [DIMENSION_WORDS[d.split]] : []),
    "preset" in d.range ? RANGE_WORDS[d.range.preset] : datesText(d.range.since, d.range.until),
  ].join(" · ");
}

export function datesText(since: string, until: string): string {
  const whole = since.endsWith("-01") && isMonthEnd(until);
  const [from, to] = whole
    ? [monthLabel(since.slice(0, 7)), monthLabel(until.slice(0, 7))]
    : [formatDate(since), formatDate(until)];
  if (from === to) return from;
  return t({ message: `${from} to ${to}`, comment: "The dates a report covers, like Dec 2025 to Nov 2026" });
}

function isMonthEnd(iso: string): boolean {
  const next = new Date(`${iso}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCDate() === 1;
}

/** What a series is called. The server names what has a name; the rest is here. */
export function seriesName(d: Definition, key: string, name: string | null): string {
  switch (key) {
    case "total":
      return MEASURE_WORDS[d.measure];
    case "in":
      return t({ message: "In", context: "money", comment: "Report series: money that came in" });
    case "out":
      return t({ message: "Out", context: "money", comment: "Report series: money that went out" });
    case "net":
      return t({ message: "Net", comment: "Report series: what came in minus what went out" });
    case "unset":
      return (d.by === "month" ? d.split : d.by) === "payee"
        ? t({ message: "No payee", comment: "Report row: transactions that name nobody. See GLOSSARY.md" })
        : categoryName(null, "");
    case "line:transfers":
      return t({ message: "Transfers to other accounts", comment: "Report row: money moved to or from an account outside the report's account filter" });
    case "line:reimbursement_surplus":
      return t({ message: "Reimbursement surplus", comment: "Row on the Income vs Expense report: what work paid back beyond what was spent, counted as income" });
    case "line:reimbursement_shortfall":
      return t({ message: "Reimbursement shortfall", comment: "Row on the Income vs Expense report: what work paid back short of what was spent, counted as an expense" });
    default:
      return name ?? "—";
  }
}

/** A column's name: a month, or a day. */
export function columnName(column: string): string {
  return column.length === 7 ? monthLabel(column) : formatDate(column);
}
