/**
 * What the report builder, the dashboard, recurring payments and ledger
 * health exchange with the server (`app/api/routers/report_builder.py`).
 *
 * `tests/test_client_agrees.py` holds each interface to the server's model.
 */

import type { RatesStatus } from "../lib/fx";
import type { ReportEntry, ReportRateUsed } from "../lib/types";

export type Measure = "spend" | "income" | "net" | "flow" | "balance";
export type Dimension = "month" | "category" | "group" | "payee" | "account" | "day";
export type Split = "group" | "category" | "account";
export type View = "bars" | "stacked" | "line" | "number" | "count" | "table" | "sparklines" | "calendar";
export type RangePreset = "latest_3" | "latest_6" | "latest_12" | "latest_24" | "this_year" | "last_year" | "all";
export type ClearedState = "uncleared" | "cleared" | "reconciled";

/** Whole groups, single categories, and the rows with none. */
export interface CategoryFilter {
  groups: string[];
  ids: string[];
  uncategorised: boolean;
}

/** A question, never figures. The server's canonical form: every key present. */
export interface Definition {
  schema_version: number;
  kind: "report";
  measure: Measure;
  by: Dimension;
  split: Split | null;
  range: { preset: RangePreset } | { since: string; until: string };
  /** "split", "base" or one ISO code. */
  currency: string;
  view: View;
  filters: {
    accounts: string[] | null;
    categories: CategoryFilter | null;
    payees: string[] | null;
    cleared: ClearedState | null;
  };
}

export interface ReportShape {
  measure: Measure;
  by: Dimension;
  split: Split | null;
  views: View[];
}

export interface BuiltIn {
  key: string;
  definition: Definition;
}

export interface ReportCatalogue {
  schema_version: number;
  measures: Measure[];
  dimensions: Dimension[];
  ranges: RangePreset[];
  cleared: ClearedState[];
  /** Every question the server answers. An allow-list. */
  shapes: ReportShape[];
  limits: { tiles: number; span: number; days: number };
  built_in: BuiltIn[];
}

export interface SavedReport {
  id: string;
  name: string;
  definition: Definition;
  revision: number;
}

export interface LoadedReport {
  report: SavedReport;
  removed_filters: string[];
}

export interface ReportSeries {
  key: string;
  name: string | null;
  values: (number | null)[];
  total_minor: number;
  total: string;
  count: number;
}

/** The answer in one currency. Panels are never added together. */
export interface ReportPanel {
  currency: string;
  series: ReportSeries[];
  total_minor: number;
  total: string;
  count: number;
  missing_months: string[];
  capped: boolean;
}

export interface ReportAnswer {
  since: string;
  until: string;
  columns: string[];
  panels: ReportPanel[];
  transfers_counted: number;
  excluded: { transfers: number; opening_balances: number; reimbursements: number };
  coverage: { months_in_range: number; months_with_activity: number };
  unresolved: Record<string, string[]>;
  converted: boolean;
  rate_source: { chain: string[]; policy: string } | null;
  rates_used: ReportRateUsed[];
  not_converted: { currency: string; count: number; months: string[] }[];
  rates_status: RatesStatus | null;
}

/** A tile's reference (`builtin:<key>`, `saved:<id>`), or a definition. */
export type ReportAsk = { report: string } | { definition: Definition };

export interface ReportResult {
  report: string | null;
  name: string | null;
  definition: Definition | null;
  answer: ReportAnswer | null;
  error: string | null;
}

export interface RegisterFilter {
  since: string | null;
  until: string | null;
  accounts: string[] | null;
  categories: string[] | null;
  uncategorised: boolean;
  payees: string[] | null;
  cleared: ClearedState | null;
  currencies: string[] | null;
}

export interface BalancePart {
  account_id: string;
  account_name: string;
  currency: string;
  opening_minor: number;
  change_minor: number;
  closing_minor: number;
  converted_minor: number | null;
}

export interface ReportRows {
  figure_minor: number;
  figure: string;
  total_minor: number;
  total: string;
  currency: string;
  converted: boolean;
  count: number;
  capped: boolean;
  entries: ReportEntry[];
  balances: BalancePart[];
  register_filter: RegisterFilter;
}

export interface Tile {
  report: string;
  span: number;
}

export interface DashboardTiles {
  tiles: Tile[];
  revision: number;
}

export interface RecurringStream {
  key: string;
  payee_name: string;
  category_name: string | null;
  currency: string;
  income: boolean;
  cadence: string;
  per_year: number;
  typical_minor: number;
  year_minor: number;
  last: string;
  next: string;
  stopped: boolean;
  varies: boolean;
  seen_twice: boolean;
  change: { from_minor: number; since: string } | null;
  count: number;
}

export interface ExpectedPayment {
  date: string;
  key: string;
  payee_name: string;
  amount_minor: number;
  currency: string;
}

export interface RecurringPaymentsAnswer {
  streams: RecurringStream[];
  years: { currency: string; year_minor: number; count: number }[];
  expected: ExpectedPayment[];
  until: string;
}

export interface HealthMonth {
  month: string;
  state: "imported" | "typed" | "missing" | "running" | "before";
  rows: number;
}

export interface AccountHealth {
  account_id: string;
  account_name: string;
  currency: string;
  months: HealthMonth[];
  missing: string[];
  last_import: string | null;
  last_row: string | null;
  reconciled_to: string | null;
  uncleared: number;
  cleared: number;
  reconciled: number;
  spend_count: number;
  spend_minor: number;
  receipt_count: number;
  receipt_minor: number;
  uncategorised_count: number;
  uncategorised_minor: number;
}

export interface ImportRun {
  batch_id: string;
  at: string;
  account_id: string | null;
  account_name: string | null;
  filename: string | null;
  created: number;
  matched: number;
  duplicates: number;
  needs_review: number;
  rejected: number;
  skipped: number;
}

export interface LedgerHealthAnswer {
  today: string;
  since: string;
  until: string;
  accounts: AccountHealth[];
  imports: ImportRun[];
}
