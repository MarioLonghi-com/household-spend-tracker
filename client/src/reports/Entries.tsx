/**
 * The transactions behind a figure, with their total: one table for every
 * report's pop-up, Income vs Expense's included.
 *
 * Each row opens in Transactions in a new tab, on the filters the figure was
 * made with (`lib/registerLink.ts`), so the report stays where it was.
 */

import { useMemo } from "react";
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { SortHeading, useSort } from "../components/bits";
import { sourceLabel } from "../lib/fx";
import { amountLang, formatDate } from "../lib/locale";
import { format } from "../lib/money";
import { fixed, moneyKey, sortRows } from "../lib/sorting";
import type { ReportEntry } from "../lib/types";

type Column = "server" | "account" | "date" | "payee" | "category" | "memo" | "amount" | "rate" | "converted";

function Amount({ minor, currency, approx, strong }: { minor: number; currency: string; approx: boolean; strong?: boolean }) {
  const text = (approx && minor !== 0 ? "≈ " : "") + format(minor, currency);
  return (
    <span className={minor === 0 ? "muted" : strong ? "report-strong" : undefined} lang={amountLang()}>
      {text}
    </span>
  );
}

export function Entries({
  entries,
  count,
  capped,
  total,
  currency,
  converted = false,
  link,
}: {
  entries: ReportEntry[];
  /** How many there are, when only the newest were sent. */
  count: number;
  capped: boolean;
  /** Over all of them. Null where the figure is not these rows added up. */
  total: number | null;
  /** What `total` is in. */
  currency: string;
  /** Every row was converted into `currency`: two columns say how. */
  converted?: boolean;
  link: (entry: ReportEntry) => string;
}) {
  // Newest first, as the server sent them, until a heading is clicked.
  const order = useSort<Column>("server");
  const sorted = useMemo(
    () =>
      sortRows(entries, order.sort, order.direction, (entry, column) => {
        switch (column) {
          case "account":
            return entry.account_name;
          case "date":
            return entry.date;
          case "payee":
            return entry.payee_name;
          case "category":
            return entry.category_name;
          case "memo":
            return entry.memo;
          case "amount":
            return moneyKey(entry.currency ?? currency, entry.amount_minor, currency);
          case "rate":
            return [fixed(entry.currency), entry.rate ? Number(entry.rate) : null];
          case "converted":
            return entry.converted_minor;
          default:
            return null;
        }
      }),
    [entries, order.sort, order.direction, currency],
  );
  const heading = (label: string, column: Column, right = false) => (
    <SortHeading
      label={label}
      column={column}
      sort={order.sort}
      direction={order.direction}
      onSort={order.onSort}
      align={right ? "right" : undefined}
    />
  );
  return (
    <>
      <p className="muted small behind-hint">
        <Trans>Click a transaction to open it in Transactions, in a new tab.</Trans>
      </p>
      <div className="behind-scroll">
        <table className="behind">
          <thead>
            <tr>
              {heading(t({ message: "Account", comment: "Column heading on the Income vs Expense report: noun, a bank or cash account. See GLOSSARY.md" }), "account")}
              {heading(t({ message: "Date", comment: "Column heading on the Income vs Expense report: noun. See GLOSSARY.md" }), "date")}
              {heading(t({ message: "Payee", comment: "Column heading on the Income vs Expense report: noun, who was paid or who paid. See GLOSSARY.md" }), "payee")}
              {heading(t({ message: "Category", comment: "Column heading on the Income vs Expense report's transaction list: noun. See GLOSSARY.md" }), "category")}
              {heading(t({ message: "Memo", comment: "Column heading on the Income vs Expense report: noun, the free-text line of a transaction. See GLOSSARY.md" }), "memo")}
              {heading(t({ message: "Amount", comment: "Column heading on the Income vs Expense report: noun, a sum of money. See GLOSSARY.md" }), "amount", true)}
              {converted && heading(t({ message: `Rate, per 1 ${currency}`, comment: "Column heading on the Income vs Expense report: the exchange rate a row was converted at" }), "rate", true)}
              {converted && heading(t({ message: `In ${currency}`, comment: "Column heading on the Income vs Expense report: a row's amount converted into the base currency" }), "converted", true)}
            </tr>
          </thead>
          <tbody>
            {sorted.map((entry) => {
              const href = link(entry);
              return (
              <tr
                key={entry.id}
                className="behind-row"
                onClick={(event) => {
                  // The date is the link itself; anywhere else on the row
                  // does what the link does.
                  if ((event.target as HTMLElement).closest("a")) return;
                  window.open(href, "_blank", "noopener");
                }}
              >
                <td>{entry.account_name}</td>
                <td className="mono">
                  <a className="behind-open" href={href} target="_blank" rel="noopener">
                    {formatDate(entry.date)}
                    <span className="sr-only">
                      {t({ message: ", open in Transactions in a new tab", comment: "Screen-reader text after a date on the Income vs Expense report's transaction list" })}
                    </span>
                  </a>
                </td>
                <td>{entry.payee_name ?? <span className="muted">—</span>}</td>
                <td>{entry.category_name ?? <span className="muted">—</span>}</td>
                <td className="muted small">{entry.memo ?? ""}</td>
                <td className="amount">
                  <Amount minor={entry.amount_minor} currency={entry.currency ?? currency} approx={false} />
                </td>
                {converted && (
                  <td className="amount mono small">
                    {entry.rate && entry.rate_source !== "base" ? (
                      <span title={`${entry.rate_date ? formatDate(entry.rate_date) : ""} · ${sourceLabel(entry.rate_source)}${entry.rate_stale ? ` · ${t({ message: "stale", comment: "State of an exchange rate: older than the household's limit" })}` : ""}`}>
                        {entry.rate}
                      </span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                )}
                {converted && (
                  <td className="amount">
                    <Amount minor={entry.converted_minor ?? 0} currency={currency} approx />
                  </td>
                )}
              </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={converted ? 7 : 5}>
                {plural(count, {
                  one: `${count} transaction`,
                  other: `${count} transactions`,
                })}
              </th>
              <td className="amount">
                {total !== null && <Amount minor={total} currency={currency} approx={converted} strong />}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {capped && (
        <p className="muted small">
          <Trans>
            Showing the {entries.length} most recent of {count}. The total
            above is over all of them — narrow the report, or open one month rather than the
            whole period.
          </Trans>
        </p>
      )}
    </>
  );
}
