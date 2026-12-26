/**
 * The rows behind one figure of a built report, of a recurring payment or of
 * a check on ledger health.
 *
 * It asks the server, which finds them in the same pass that made the figure:
 * a pop-up that put the rows together itself could disagree with the number it
 * explains. A figure in several currencies is never here, because no panel is.
 */

import { useQuery } from "@tanstack/react-query";
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { Dialog, Empty, Problem, SortHeading, useSort } from "../components/bits";
import { api } from "../lib/api";
import { amountLang, formatDate, listText } from "../lib/locale";
import { format } from "../lib/money";
import { registerHref } from "../lib/registerLink";
import { moneyKey, sortRows } from "../lib/sorting";
import type { Household, ReportEntry } from "../lib/types";
import type { RegisterPreset } from "../screens/Register";
import { presetFor } from "./definition";
import { Entries } from "./Entries";
import { OpenInTransactions } from "./OpenInTransactions";
import type { BalancePart, RegisterFilter, ReportAsk, ReportRows } from "./types";

/** Which figure: its name, and how to ask for what is behind it. */
export type Figure = { title: string; note?: string } & (
  | { path: string }
  | { ask: ReportAsk; currency: string; series?: string; column?: string }
);

function rowsOf(household: Household, figure: Figure): Promise<ReportRows> {
  const base = `/households/${household.id}/reports`;
  if ("path" in figure) return api.get<ReportRows>(`${base}/${figure.path}`);
  const { ask, currency, series, column } = figure;
  return api.post<ReportRows>(`${base}/behind`, { ...ask, currency, series, column });
}

/** Where one row opens in Transactions: the figure's filters, on that row. */
function linkTo(household: Household, filter: RegisterFilter, entry: ReportEntry): string {
  return registerHref({
    household: household.id,
    open: entry.id,
    since: filter.since,
    until: filter.until,
    categories: filter.categories,
    backlog: filter.uncategorised,
    currency: filter.currencies?.length === 1 ? filter.currencies[0] : null,
    accounts: filter.accounts,
  });
}

export function RowsBehind({
  household,
  figure,
  onClose,
  onOpenRegister,
}: {
  household: Household;
  figure: Figure;
  onClose: () => void;
  onOpenRegister: (preset: RegisterPreset) => void;
}) {
  const rows = useQuery({
    queryKey: ["report-rows", household.id, figure],
    queryFn: () => rowsOf(household, figure),
  });
  const found = rows.data;
  return (
    <Dialog title={figure.title} onClose={onClose} wide>
      <Problem error={rows.error} />
      {rows.isLoading ? (
        <p className="muted"><Trans comment="Sentence on a report's list of transactions">Loading…</Trans></p>
      ) : !found ? null : (
        <>
          {figure.note && <p className="muted small">{figure.note}</p>}
          {found.balances.length > 0 && <Balances rows={found} household={household} />}
          {found.entries.length === 0 ? (
            <Empty>
              {found.balances.length > 0 ? (
                <Trans>No transactions moved it in that month.</Trans>
              ) : (
                <Trans>Nothing went into this one.</Trans>
              )}
            </Empty>
          ) : (
            <>
              <OpenInTransactions onOpen={() => onOpenRegister(presetFor(found.register_filter))} />
              <Entries
                entries={found.entries}
                count={found.count}
                capped={found.capped}
                // A balance is every row there ever was; these are one month's.
                total={found.balances.length > 0 ? null : found.total_minor}
                currency={found.currency}
                converted={found.converted && found.balances.length === 0}
                link={(entry) => linkTo(household, found.register_filter, entry)}
              />
            </>
          )}
        </>
      )}
    </Dialog>
  );
}

type BalanceColumn = "server" | "account" | "opening" | "change" | "closing" | "converted";

/** A balance taken apart: each account before the month, what moved, and after. */
function Balances({ rows, household }: { rows: ReportRows; household: Household }) {
  const order = useSort<BalanceColumn>("server");
  const money = (one: BalancePart, minor: number) => moneyKey(one.currency, minor, household.base_currency);
  const sorted = sortRows(rows.balances, order.sort, order.direction, (one, column) => {
    switch (column) {
      case "account":
        return one.account_name;
      case "opening":
        return money(one, one.opening_minor);
      case "change":
        return money(one, one.change_minor);
      case "closing":
        return money(one, one.closing_minor);
      case "converted":
        return one.converted_minor;
      default:
        return null;
    }
  });
  const heading = (label: string, column: BalanceColumn, right = true) => (
    <SortHeading label={label} column={column} {...order} align={right ? "right" : undefined} />
  );
  const lang = amountLang();
  const without = rows.converted
    ? rows.balances.filter((one) => one.converted_minor === null).map((one) => one.account_name)
    : [];
  return (
    <>
      <div className="matrix-scroll">
        <table className="behind behind-balances">
          <thead>
            <tr>
              {heading(t({ message: "Account", comment: "Column heading on a report's list of balances: noun, a bank or cash account. See GLOSSARY.md" }), "account", false)}
              {heading(t({ message: "Before", comment: "Column heading on a report's list of balances: the balance at the start of the month" }), "opening")}
              {heading(t({ message: "Change", context: "balance movement", comment: "Column heading on a report's list of balances: noun, what the month added or took" }), "change")}
              {heading(t({ message: "Balance", comment: "Column heading on a report's list of balances: at the end of the month. See GLOSSARY.md" }), "closing")}
              {rows.converted && heading(t({ message: `In ${rows.currency}`, comment: "Column heading on the Income vs Expense report: a row's amount converted into the base currency" }), "converted")}
            </tr>
          </thead>
          <tbody>
            {sorted.map((one) => (
              <tr key={one.account_id}>
                <td>{one.account_name}</td>
                <td className="amount" lang={lang}>{format(one.opening_minor, one.currency)}</td>
                <td className="amount" lang={lang}>{format(one.change_minor, one.currency)}</td>
                <td className="amount" lang={lang}>{format(one.closing_minor, one.currency)}</td>
                {rows.converted && (
                  <td className="amount" lang={lang}>
                    {one.converted_minor === null ? "—" : `≈ ${format(one.converted_minor, rows.currency)}`}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={rows.converted ? 4 : 3}>
                {plural(rows.balances.length, { one: "# account", other: "# accounts" })}
              </th>
              <td className="amount" lang={lang}>
                {rows.converted ? "≈ " : ""}
                {format(rows.figure_minor, rows.currency)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {without.length > 0 && (
        <p className="muted small">
          <Trans>No exchange rate for {listText(without)}, so it is not in the total.</Trans>
        </p>
      )}
      <h3>
        <Trans>What moved it, from {formatDate(rows.register_filter.since ?? "")}</Trans>
      </h3>
    </>
  );
}
