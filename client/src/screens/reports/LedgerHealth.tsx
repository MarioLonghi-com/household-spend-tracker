/**
 * Ledger health: how far the other reports can be trusted (#83).
 *
 * Per account: the months with nothing in them, how far back the last
 * reconciled statement is, and what is not cleared, has no receipt or has no
 * category. A month nobody imported is shown as missing, never as a month
 * without spending. It marks nothing and changes nothing; each count opens the
 * rows, and from there Transactions, where the work is.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLingui } from "@lingui/react";
import { Empty, Problem, SortHeading, useSort } from "../../components/bits";
import { DateRange, type Range } from "../../components/DateRange";
import { api } from "../../lib/api";
import { formatCount, formatDate, listText, monthLabel, numberFormat } from "../../lib/locale";
import { sortRows } from "../../lib/sorting";
import type { Household } from "../../lib/types";
import { RowsBehind, type Figure } from "../../reports/RowsBehind";
import { reportsPath } from "../../reports/queries";
import type { AccountHealth, HealthMonth, ImportRun, LedgerHealthAnswer } from "../../reports/types";
import type { RegisterPreset } from "../Register";

/** Older than this, a reconciled statement says little about today. */
const OLD_DAYS = 90;

type Check = "uncleared" | "cleared" | "no_receipt" | "uncategorised";
type Column = "account" | "months" | "reconciled" | "open" | "receipts" | "uncategorised";

export function LedgerHealth({
  household,
  onOpenRegister,
}: {
  household: Household;
  onOpenRegister: (preset: RegisterPreset) => void;
}) {
  useLingui();
  const year = new Date().getFullYear();
  const [range, setRange] = useState<Range>({ since: `${year}-01-01`, until: `${year}-12-31` });
  const [figure, setFigure] = useState<Figure | null>(null);
  const query = new URLSearchParams();
  if (range.since) query.set("since", range.since);
  if (range.until) query.set("until", range.until);
  const dates = query.toString();
  const found = useQuery({
    queryKey: ["ledger-health", household.id, dates],
    queryFn: () => api.get<LedgerHealthAnswer>(reportsPath(household, `health?${dates}`)),
    placeholderData: (was) => was,
  });

  if (!found.data)
    return found.error ? (
      <Problem error={found.error} />
    ) : (
      <p className="muted"><Trans comment="Text on the app's menu and frame">Loading…</Trans></p>
    );
  const { accounts, imports, today } = found.data;
  if (accounts.length === 0)
    return <Empty><Trans>There are no accounts yet, so there is nothing to check.</Trans></Empty>;

  const open = (one: AccountHealth, check: Check, what: string) =>
    setFigure({
      title: `${one.account_name}, ${what}`,
      path: `health/behind?${new URLSearchParams({
        account_id: one.account_id,
        check,
        ...(range.since ? { since: range.since } : {}),
        ...(range.until ? { until: range.until } : {}),
      })}`,
    });

  return (
    <>
      <Problem error={found.error} />
      <Accounts accounts={accounts} today={today} onOpen={open} />
      <p className="muted small">
        <Trans>A dashed square is a month with no transactions: probably not imported, rather than nothing spent. The pale square is this month, still running.</Trans>
      </p>
      <div className="health-dates">
        <span className="muted small"><Trans>Receipts are counted for these dates:</Trans></span>
        <DateRange value={range} onChange={setRange} omit={["all", "month", "3-months"]} />
      </div>
      <Imports imports={imports} />
      {figure && (
        <RowsBehind household={household} figure={figure} onClose={() => setFigure(null)} onOpenRegister={onOpenRegister} />
      )}
    </>
  );
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

function Accounts({
  accounts,
  today,
  onOpen,
}: {
  accounts: AccountHealth[];
  today: string;
  onOpen: (one: AccountHealth, check: Check, what: string) => void;
}) {
  const { sort, direction, onSort } = useSort<Column>("account");
  const share = (one: AccountHealth) => (one.spend_count ? one.receipt_count / one.spend_count : null);
  const rows = sortRows(accounts, sort, direction, (one, column) => {
    switch (column) {
      case "account":
        return one.account_name;
      case "months":
        return one.missing.length;
      case "reconciled":
        return one.reconciled_to;
      case "open":
        return one.uncleared + one.cleared;
      case "receipts":
        return share(one);
      default:
        return one.uncategorised_count;
    }
  });
  const heading = (label: string, column: Column, right = false) => (
    <SortHeading label={label} column={column} sort={sort} direction={direction} onSort={onSort} align={right ? "right" : undefined} />
  );
  const percent = numberFormat({ style: "percent", maximumFractionDigits: 0 });
  const words = {
    uncleared: t({ message: "uncleared", comment: "After an account's name, lower case: its transactions not yet seen on a statement. See GLOSSARY.md" }),
    cleared: t({ message: "cleared, not reconciled", comment: "After an account's name, lower case: its transactions the bank has but nobody has checked. See GLOSSARY.md" }),
    no_receipt: t({ message: "without a receipt", comment: "After an account's name, lower case: its spending that has no receipt. See GLOSSARY.md" }),
    uncategorised: t({ message: "uncategorised", comment: "After an account's name, lower case: its transactions with no category. See GLOSSARY.md" }),
  };
  const count = (one: AccountHealth, check: Check, n: number, text: string) =>
    n === 0 ? (
      <span className="muted">{text}</span>
    ) : (
      <button type="button" className="figure-open" title={t`What went into ${`${one.account_name}, ${words[check]}`}`} onClick={() => onOpen(one, check, words[check])}>
        {text}
      </button>
    );
  return (
    <div className="matrix-scroll">
      <table className="report-view-table health-table">
        <thead>
          <tr>
            {heading(t({ message: "Account", comment: "Column heading on Ledger health: noun. See GLOSSARY.md" }), "account")}
            {heading(t({ message: "The last 18 months", comment: "Column heading on Ledger health: a small square for each month" }), "months")}
            {heading(t({ message: "Reconciled to", comment: "Column heading on Ledger health: the date up to which the account agrees with a statement. See GLOSSARY.md" }), "reconciled")}
            {heading(t({ message: "Not reconciled", comment: "Column heading on Ledger health: how many transactions. See GLOSSARY.md" }), "open", true)}
            {heading(t({ message: "With a receipt", comment: "Column heading on Ledger health: the part of the spending that has one. See GLOSSARY.md" }), "receipts", true)}
            {heading(t({ message: "Uncategorised", comment: "Column heading on Ledger health: how many transactions have no category. See GLOSSARY.md" }), "uncategorised", true)}
          </tr>
        </thead>
        <tbody>
          {rows.map((one) => {
            const age = one.reconciled_to ? daysBetween(one.reconciled_to, today) : 0;
            const part = share(one);
            const without = one.spend_count - one.receipt_count;
            const ofAmount = one.spend_minor ? percent.format(one.receipt_minor / one.spend_minor) : null;
            return (
              <tr key={one.account_id}>
                <th scope="row">
                  {one.account_name}
                  <span className="muted small block">{one.currency}</span>
                </th>
                <td>
                  <Strip months={one.months} />
                  <span className="small block">
                    {one.missing.length > 0
                      ? t({ message: `Missing: ${listText(one.missing.map(monthLabel))}`, comment: "Ledger health: the months with no transactions" })
                      : one.last_row
                        ? t({ message: "No gaps", comment: "Ledger health: every month has transactions" })
                        : t({ message: "No transactions yet", comment: "Ledger health: an empty account" })}
                  </span>
                </td>
                <td>
                  {one.reconciled_to ? (
                    <>
                      <span className="mono">{formatDate(one.reconciled_to)}</span>
                      <span className={`small block${age > OLD_DAYS ? " health-old" : " muted"}`}>
                        {plural(Math.max(age, 0), { one: "# day ago", other: "# days ago" })}
                      </span>
                    </>
                  ) : (
                    <span className="muted"><Trans comment="Ledger health: this account was never reconciled. See GLOSSARY.md">Never</Trans></span>
                  )}
                </td>
                <td className="amount">
                  {count(one, "cleared", one.cleared, plural(one.cleared, { one: "# cleared", other: "# cleared" }))}
                  <span className="block">
                    {count(one, "uncleared", one.uncleared, plural(one.uncleared, { one: "# uncleared", other: "# uncleared" }))}
                  </span>
                </td>
                <td className="amount">
                  {part === null ? (
                    <span className="muted">—</span>
                  ) : (
                    <>
                      {count(one, "no_receipt", without, percent.format(part))}
                      {ofAmount && (
                        <span className="muted small block">
                          {t({ message: `${ofAmount} of the amount`, comment: "Ledger health: how much of the money spent has a receipt, in percent" })}
                        </span>
                      )}
                    </>
                  )}
                </td>
                <td className="amount">{count(one, "uncategorised", one.uncategorised_count, formatCount(one.uncategorised_count))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function monthState(one: HealthMonth): string {
  const month = monthLabel(one.month);
  const rows = plural(one.rows, { one: "# transaction", other: "# transactions" });
  switch (one.state) {
    case "imported":
      return t({ message: `${month}: imported, ${rows}`, comment: "Ledger health, a month's square. {rows} is like: 12 transactions" });
    case "typed":
      return t({ message: `${month}: typed in, ${rows}`, comment: "Ledger health, a month's square: nothing was imported. {rows} is like: 12 transactions" });
    case "running":
      return t({ message: `${month}: still running, ${rows}`, comment: "Ledger health, a month's square: this month. {rows} is like: 12 transactions" });
    case "missing":
      return t({ message: `${month}: nothing`, comment: "Ledger health, a month's square: no transactions at all" });
    default:
      return t({ message: `${month}: before the first transaction`, comment: "Ledger health, a month's square: the account did not exist yet" });
  }
}

function Strip({ months }: { months: HealthMonth[] }) {
  return (
    <span className="health-strip" aria-hidden="true">
      {months.map((one) => (
        <i key={one.month} className={`health-${one.state}`} title={monthState(one)} />
      ))}
    </span>
  );
}

type ImportColumn = "at" | "account" | "file" | "created" | "had" | "attention";

/** The newest imports, and what each one made of its file. */
function Imports({ imports }: { imports: ImportRun[] }) {
  const { sort, direction, onSort } = useSort<ImportColumn>("at", "desc");
  if (imports.length === 0) return null;
  const had = (one: ImportRun) => one.matched + one.duplicates;
  const attention = (one: ImportRun) => one.needs_review + one.rejected;
  const rows = sortRows(imports, sort, direction, (one, column) => {
    switch (column) {
      case "at":
        return one.at;
      case "account":
        return one.account_name;
      case "file":
        return one.filename;
      case "created":
        return one.created;
      case "had":
        return had(one);
      default:
        return attention(one);
    }
  });
  const heading = (label: string, column: ImportColumn, right = false) => (
    <SortHeading label={label} column={column} sort={sort} direction={direction} onSort={onSort} align={right ? "right" : undefined} />
  );
  return (
    <>
      <h2><Trans comment="Heading on Ledger health: the statements imported most recently">The latest imports</Trans></h2>
      <div className="matrix-scroll">
        <table className="report-view-table">
          <thead>
            <tr>
              {heading(t({ message: "Date", comment: "Column heading on Ledger health: when a statement was imported. See GLOSSARY.md" }), "at")}
              {heading(t({ message: "Account", comment: "Column heading on Ledger health: noun. See GLOSSARY.md" }), "account")}
              {heading(t({ message: "File", comment: "Column heading on Ledger health: noun, the statement's file name" }), "file")}
              {heading(t({ message: "New", context: "import outcome", comment: "Import outcome: the line becomes a new transaction. See GLOSSARY.md" }), "created", true)}
              {heading(t({ message: "Already there", comment: "Column heading on Ledger health: lines of a statement the ledger had already" }), "had", true)}
              {heading(t({ message: "Not imported", comment: "Column heading on Ledger health: lines of a statement that could not be read or need a decision" }), "attention", true)}
            </tr>
          </thead>
          <tbody>
            {rows.map((one) => (
              <tr key={one.batch_id}>
                <td className="mono">{formatDate(one.at)}</td>
                <td>{one.account_name ?? <span className="muted">—</span>}</td>
                <td className="health-file">{one.filename ?? <span className="muted">—</span>}</td>
                <td className="amount">{formatCount(one.created)}</td>
                <td className="amount">{formatCount(had(one))}</td>
                <td className="amount">{formatCount(attention(one))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
