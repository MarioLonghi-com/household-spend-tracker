/**
 * Recurring payments: what the household has committed to paying (#72).
 *
 * Detected from the rows each time -- by payee, amount and the days between --
 * and stored nowhere, so there is nothing to keep up to date and nothing to
 * dismiss. The next 90 days are what would follow if each keeps its rhythm,
 * and the page says that they are inferred, not scheduled.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLingui } from "@lingui/react";
import { Empty, Problem, SortHeading, useSort } from "../../components/bits";
import { api } from "../../lib/api";
import { amountLang, formatDate } from "../../lib/locale";
import { format } from "../../lib/money";
import { moneyKey, sortRows } from "../../lib/sorting";
import type { Household } from "../../lib/types";
import { RowsBehind, type Figure } from "../../reports/RowsBehind";
import { reportsPath } from "../../reports/queries";
import type { ExpectedPayment, RecurringPaymentsAnswer, RecurringStream } from "../../reports/types";
import type { RegisterPreset } from "../Register";

const CADENCE_WORDS: Record<string, string> = {
  get weekly() { return t({ message: "Every week", comment: "How often a payment recurs" }); },
  get two_weekly() { return t({ message: "Every two weeks", comment: "How often a payment recurs" }); },
  get four_weekly() { return t({ message: "Every four weeks", comment: "How often a payment recurs" }); },
  get monthly() { return t({ message: "Every month", comment: "How often a payment recurs" }); },
  get two_monthly() { return t({ message: "Every two months", comment: "How often a payment recurs" }); },
  get quarterly() { return t({ message: "Every three months", comment: "How often a payment recurs" }); },
  get half_yearly() { return t({ message: "Every six months", comment: "How often a payment recurs" }); },
  get yearly() { return t({ message: "Every year", comment: "How often a payment recurs" }); },
};

export function cadenceWord(cadence: string): string {
  return CADENCE_WORDS[cadence] ?? cadence;
}

type Column = "payee" | "amount" | "often" | "year" | "next";

export function RecurringPayments({
  household,
  onOpenRegister,
}: {
  household: Household;
  onOpenRegister: (preset: RegisterPreset) => void;
}) {
  useLingui();
  const [figure, setFigure] = useState<Figure | null>(null);
  const found = useQuery({
    queryKey: ["recurring-payments", household.id],
    queryFn: () => api.get<RecurringPaymentsAnswer>(reportsPath(household, "recurring")),
  });
  if (found.error) return <Problem error={found.error} />;
  if (!found.data) return <p className="muted"><Trans comment="Text on the app's menu and frame">Loading…</Trans></p>;

  const { streams, years, expected } = found.data;
  const running = streams.filter((one) => !one.income && !one.stopped);
  const stopped = streams.filter((one) => one.stopped);
  const income = streams.filter((one) => one.income && !one.stopped);
  const open = (one: RecurringStream) =>
    setFigure({ title: one.payee_name, path: `recurring/behind?stream=${encodeURIComponent(one.key)}` });

  return (
    <>
      {streams.length === 0 ? (
        <Empty>
          <Trans>Nothing recurs yet. A payment shows here once the same payee has been paid about the same amount at a steady interval.</Trans>
        </Empty>
      ) : (
        <>
          {years.length > 0 && (
            <dl className="report-figures">
              {years.map((one) => (
                <div key={one.currency}>
                  <dt>{t({ message: `Cost per year, ${one.currency}`, comment: "Headline on Recurring payments: what a year of the recurring payments in this currency comes to" })}</dt>
                  <dd lang={amountLang()}>{format(-one.year_minor, one.currency)}</dd>
                  <p className="muted small">{plural(one.count, { one: "# payment", other: "# payments" })}</p>
                </div>
              ))}
            </dl>
          )}
          {running.length > 0 ? (
            <Streams household={household} streams={running} onOpen={open} />
          ) : (
            <p className="muted"><Trans>No bills or subscriptions found that are still being paid.</Trans></p>
          )}
          <div className="two-up">
            <Expected household={household} expected={expected} />
            <section className="tile">
              <h2><Trans comment="Heading on Recurring payments: money that comes in at a steady interval">Regular income</Trans></h2>
              {income.length === 0 ? (
                <p className="muted small"><Trans comment="Recurring payments: an empty list of payments">None found.</Trans></p>
              ) : (
                <ul className="plain-list">
                  {income.map((one) => (
                    <li key={one.key}>
                      <span>
                        {one.payee_name}
                        <span className="muted small block">{cadenceWord(one.cadence)}</span>
                      </span>
                      <button type="button" className="figure-open mono" onClick={() => open(one)}>
                        <span lang={amountLang()}>{format(one.typical_minor, one.currency)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <h2><Trans comment="Heading on Recurring payments: payments that used to recur and no longer do">Stopped</Trans></h2>
              {stopped.length === 0 ? (
                <p className="muted small"><Trans comment="Recurring payments: an empty list of payments">None found.</Trans></p>
              ) : (
                <ul className="plain-list">
                  {stopped.map((one) => {
                    const last = formatDate(one.last);
                    const next = formatDate(one.next);
                    return (
                      <li key={one.key}>
                        <span>
                          {one.payee_name}
                          <span className="muted small block">
                            {t({ message: `Last on ${last}, expected again on ${next}`, comment: "Recurring payments: one that stopped. Both are dates" })}
                          </span>
                        </span>
                        <button type="button" className="figure-open mono" onClick={() => open(one)}>
                          <span lang={amountLang()}>{amountText(one)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
      {figure && (
        <RowsBehind household={household} figure={figure} onClose={() => setFigure(null)} onOpenRegister={onOpenRegister} />
      )}
    </>
  );
}

/** A payment as what it costs; income as what it brings. */
function amountText(one: RecurringStream): string {
  return format(one.income ? one.typical_minor : -one.typical_minor, one.currency);
}

function Streams({
  household,
  streams,
  onOpen,
}: {
  household: Household;
  streams: RecurringStream[];
  onOpen: (one: RecurringStream) => void;
}) {
  const { sort, direction, onSort } = useSort<Column>("year", "desc");
  const rows = sortRows(streams, sort, direction, (one, column) => {
    switch (column) {
      case "payee":
        return one.payee_name;
      case "amount":
        return moneyKey(one.currency, -one.typical_minor, household.base_currency);
      case "often":
        return one.per_year;
      case "year":
        return moneyKey(one.currency, -one.year_minor, household.base_currency);
      default:
        return one.next;
    }
  });
  const heading = (label: string, column: Column, right = false) => (
    <SortHeading label={label} column={column} sort={sort} direction={direction} onSort={onSort} align={right ? "right" : undefined} />
  );
  return (
    <div className="matrix-scroll">
      <table className="report-view-table">
        <thead>
          <tr>
            {heading(t({ message: "Payee", comment: "Column heading on Recurring payments: noun, who is paid. See GLOSSARY.md" }), "payee")}
            {heading(t({ message: "Typical amount", comment: "Column heading on Recurring payments" }), "amount", true)}
            {heading(t({ message: "How often", comment: "Column heading on Recurring payments" }), "often")}
            {heading(t({ message: "A year", comment: "Column heading on Recurring payments: what twelve months of it cost" }), "year", true)}
            {heading(t({ message: "Next expected", comment: "Column heading on Recurring payments: an estimated date" }), "next")}
            <th><Trans comment="Column heading on Recurring payments: remarks, like a changed price">Worth knowing</Trans></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((one) => (
            <tr key={one.key}>
              <th scope="row">
                {one.payee_name}
                {one.category_name && <span className="muted small block">{one.category_name}</span>}
              </th>
              <td className="amount">
                <button type="button" className="figure-open" title={t`What went into ${one.payee_name}`} onClick={() => onOpen(one)}>
                  <span lang={amountLang()}>{amountText(one)}</span>
                </button>
              </td>
              <td>{cadenceWord(one.cadence)}</td>
              <td className="amount" lang={amountLang()}>{format(-one.year_minor, one.currency)}</td>
              <td className="mono">{formatDate(one.next)}</td>
              <td className="small">{remarks(one)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function remarks(one: RecurringStream): string {
  const said: string[] = [];
  if (one.change) {
    const was = format(-one.change.from_minor, one.currency);
    const since = formatDate(one.change.since);
    said.push(t({ message: `Was ${was} before ${since}.`, comment: "Recurring payments: the price changed. An amount and a date" }));
  }
  if (one.varies) said.push(t`The amount varies.`);
  if (one.seen_twice) said.push(t({ message: "Seen only twice.", comment: "Recurring payments: found on two payments alone, so less certain" }));
  return said.join(" ");
}

type ExpectedColumn = "date" | "payee" | "amount";

function Expected({ household, expected }: { household: Household; expected: ExpectedPayment[] }) {
  const { sort, direction, onSort } = useSort<ExpectedColumn>("date");
  const rows = sortRows(expected, sort, direction, (one, column) =>
    column === "date"
      ? one.date
      : column === "payee"
        ? one.payee_name
        : moneyKey(one.currency, -one.amount_minor, household.base_currency),
  );
  const heading = (label: string, column: ExpectedColumn, right = false) => (
    <SortHeading label={label} column={column} sort={sort} direction={direction} onSort={onSort} align={right ? "right" : undefined} />
  );
  return (
    <section className="tile">
      <h2><Trans comment="Heading on Recurring payments: what would be paid if each keeps its rhythm">Expected in the next 90 days</Trans></h2>
      <p className="muted small">
        <Trans>Inferred from the payments above and nothing else. The dates and amounts are estimates, not scheduled payments.</Trans>
      </p>
      {rows.length === 0 ? (
        <p className="muted small"><Trans comment="Recurring payments: an empty list of payments">None found.</Trans></p>
      ) : (
        <div className="expected-scroll">
          <table className="report-view-table">
            <thead>
              <tr>
                {heading(t({ message: "Around", comment: "Column heading on Recurring payments: the estimated date a payment is expected, so on or near it" }), "date")}
                {heading(t({ message: "Payee", comment: "Column heading on Recurring payments: noun, who is paid. See GLOSSARY.md" }), "payee")}
                {heading(t({ message: "Amount", comment: "Column heading on a report's table: noun, a sum of money. See GLOSSARY.md" }), "amount", true)}
              </tr>
            </thead>
            <tbody>
              {rows.map((one) => (
                <tr key={`${one.key}-${one.date}`}>
                  <td className="mono">{formatDate(one.date)}</td>
                  <td>{one.payee_name}</td>
                  <td className="amount" lang={amountLang()}>{format(-one.amount_minor, one.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
