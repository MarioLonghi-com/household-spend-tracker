/**
 * One report's answer, drawn as its definition asks: the same component on a
 * dashboard tile and in the report builder.
 *
 * Nothing is computed here beyond what a drawing needs. Every figure is the
 * server's, in one currency; a panel per currency, never added together. Every
 * figure opens the rows behind it, and every chart has its table.
 */

import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { DayCalendar, shadesFor } from "../charts/DayCalendar";
import { RankBars } from "../charts/RankBars";
import { Sparkline } from "../charts/Sparkline";
import { Legend, TimePlot, type PlotSeries } from "../charts/TimePlot";
import { addValues, OTHER, slotsFor } from "../charts/scale";
import { SortHeading, useSort } from "../components/bits";
import { amountLang, formatCount, formatDate, listText, monthLabel, monthShort, numberFormat } from "../lib/locale";
import { format, formatShort, minorFactor } from "../lib/money";
import { sortRows } from "../lib/sorting";
import type { Household } from "../lib/types";
import type { RegisterPreset } from "../screens/Register";
import { RowsBehind, type Figure } from "./RowsBehind";
import type { Definition, ReportAnswer, ReportAsk, ReportPanel, ReportSeries } from "./types";
import { columnName, datesText, DIMENSION_WORDS, seriesName } from "./words";

/** How many bars a chart of categories or payees draws; the table has them all. */
const RANKED = 8;

type Drill = { series?: ReportSeries; column?: string };

export function ReportView({
  household,
  ask,
  title,
  definition,
  answer,
  asTable = false,
  onOpenRegister,
}: {
  household: Household;
  /** What the figures came from, to ask for the rows behind one. */
  ask: ReportAsk;
  title: string;
  definition: Definition;
  answer: ReportAnswer;
  /** The chart's figures instead of the chart. */
  asTable?: boolean;
  onOpenRegister: (preset: RegisterPreset) => void;
}) {
  const [figure, setFigure] = useState<Figure | null>(null);
  const slots = useMemo(
    () => slotsFor(answer.panels.map((panel) => panel.series.map((one) => one.key))),
    [answer],
  );
  const several = answer.panels.length > 1;

  const open = (panel: ReportPanel, { series, column }: Drill) => {
    const parts = [
      series ? seriesName(definition, series.key, series.name) : title,
      ...(column ? [columnName(column)] : []),
    ];
    setFigure({
      ask,
      currency: panel.currency,
      series: series?.key,
      column,
      title: parts.join(", "),
    });
  };

  return (
    <>
      {answer.panels.length === 0 ? (
        <p className="muted">
          {definition.view === "count" ? (
            <Trans>No transactions: nothing to do here.</Trans>
          ) : (
            <Trans>Nothing matches these settings.</Trans>
          )}
        </p>
      ) : (
        <div className="panels">
          {answer.panels.map((panel, at) => (
            <section key={panel.currency} className="panel-of" aria-label={panel.currency}>
              {(several || answer.converted) && (
                <h3>
                  {answer.converted
                    ? t({ message: `All, in ${panel.currency}`, comment: "Choice on the Income vs Expense report: every currency, converted into the household's base currency" })
                    : panel.currency}
                </h3>
              )}
              <PanelView
                definition={definition}
                answer={answer}
                panel={panel}
                slots={slots[at]}
                title={title}
                asTable={asTable}
                onOpen={(drill) => open(panel, drill)}
              />
              {panel.missing_months.length > 0 && definition.by !== "day" && (
                <p className="muted small">
                  <Trans>No transactions at all in {listText(panel.missing_months.map(monthLabel))}: probably not imported, rather than nothing spent.</Trans>
                </p>
              )}
              {panel.capped && (
                <p className="muted small">
                  <Trans>Only the {formatCount(panel.series.length)} largest are listed. The total is of them all.</Trans>
                </p>
              )}
            </section>
          ))}
        </div>
      )}
      <Notes definition={definition} answer={answer} />
      {figure && (
        <RowsBehind
          household={household}
          figure={figure}
          onClose={() => setFigure(null)}
          onOpenRegister={onOpenRegister}
        />
      )}
    </>
  );
}

/** What the figures leave out or count in a way that needs saying. */
function Notes({ definition, answer }: { definition: Definition; answer: ReportAnswer }) {
  const gone = Object.values(answer.unresolved).flat().length;
  const notes: ReactNode[] = [];
  if (answer.transfers_counted > 0)
    notes.push(
      plural(answer.transfers_counted, {
        one: "Includes # transfer to or from an account outside this filter.",
        other: "Includes # transfers to or from accounts outside this filter.",
      }),
    );
  if (gone > 0)
    notes.push(
      plural(gone, {
        one: "# thing this report filters on no longer exists. Choose the filter again to clear it.",
        other: "# things this report filters on no longer exist. Choose the filters again to clear them.",
      }),
    );
  for (const one of answer.not_converted) {
    const { currency } = one;
    notes.push(
      definition.measure === "balance"
        ? t`Some ${currency} balances had no exchange rate and are not in these figures.`
        : plural(one.count, {
            one: `# ${currency} transaction had no exchange rate and is not in these figures.`,
            other: `# ${currency} transactions had no exchange rate and are not in these figures.`,
          }),
    );
  }
  if (notes.length === 0) return null;
  return (
    <ul className="report-view-notes muted small">
      {notes.map((note, at) => (
        <li key={at}>{note}</li>
      ))}
    </ul>
  );
}

type PanelProps = {
  definition: Definition;
  answer: ReportAnswer;
  panel: ReportPanel;
  slots: Map<string, number>;
  title: string;
  asTable: boolean;
  onOpen: (drill: Drill) => void;
};

function PanelView(props: PanelProps) {
  const { definition: d, asTable } = props;
  const view = asTable ? "table" : d.view;
  switch (view) {
    case "number":
      return <BigNumber {...props} />;
    case "count":
      return <Count {...props} />;
    case "sparklines":
      return <Sparks {...props} />;
    case "calendar":
      return <Calendar {...props} />;
    case "bars":
    case "stacked":
    case "line":
      return d.by === "month" ? <Plot {...props} /> : <Ranked {...props} />;
    default:
      return d.by === "month" || d.by === "day" ? <ColumnTable {...props} /> : <RankTable {...props} />;
  }
}

function useMoney({ panel, answer }: { panel: ReportPanel; answer: ReportAnswer }) {
  return (minor: number) => `${answer.converted && minor !== 0 ? "≈ " : ""}${format(minor, panel.currency)}`;
}

/** A figure as a button with its rows behind it, or as text where there are none. */
function Open({ text, zero, label, onOpen }: { text: string; zero: boolean; label: string; onOpen: () => void }) {
  if (zero) return <span className="muted" lang={amountLang()}>{text}</span>;
  return (
    <button type="button" className="figure-open" title={t`What went into ${label}`} onClick={onOpen}>
      <span lang={amountLang()}>{text}</span>
    </button>
  );
}

function thisMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function BigNumber({ definition: d, answer, panel, title, onOpen }: PanelProps) {
  const money = useMoney({ panel, answer });
  const last = answer.columns[answer.columns.length - 1];
  return (
    <>
      <div className="big-figure mono">
        <Open text={money(panel.total_minor)} zero={panel.total_minor === 0} label={title} onOpen={() => onOpen({})} />
      </div>
      <p className="muted small">
        {d.measure === "balance" && last
          ? last >= thisMonth()
            ? t({ message: "As of today", comment: "Under a balance: it is today's, because the month is still running" })
            : t({ message: `At the end of ${monthLabel(last)}`, comment: "Under a balance: the month it is the balance of" })
          : datesText(answer.since, answer.until)}
      </p>
    </>
  );
}

function Count({ definition: d, answer, panel, title, onOpen }: PanelProps) {
  const money = useMoney({ panel, answer });
  // Signed as the rows are, so this is the total the pop-up shows under them.
  const worth = money(d.measure === "spend" ? 0 - panel.total_minor : panel.total_minor);
  return (
    <>
      <div className="big-figure mono">
        <Open
          text={plural(panel.count, { one: "# transaction", other: "# transactions" })}
          zero={panel.count === 0}
          label={title}
          onOpen={() => onOpen({})}
        />
      </div>
      <p className="muted small">{t({ message: `adding up to ${worth}`, comment: "Under a number of transactions: what they come to" })}</p>
    </>
  );
}

/** The series a chart draws: those with a colour, and the rest folded into one. */
function drawn(d: Definition, panel: ReportPanel, slots: Map<string, number>) {
  const own = panel.series.filter((one) => slots.has(one.key));
  const rest = panel.series.filter((one) => !slots.has(one.key));
  const named = own.map((one) => ({
    key: one.key,
    slot: slots.get(one.key)!,
    label: seriesName(d, one.key, one.name),
    values: one.values,
  }));
  if (rest.length === 0) return named;
  return [
    ...named,
    {
      key: "others",
      slot: OTHER,
      label: t({
        message: plural(rest.length, { one: "# more, together", other: "# more, together" }),
        comment: "In a chart's legend: the smaller categories, groups or accounts, drawn as one",
      }),
      values: addValues(rest.map((one) => one.values)),
    },
  ];
}

function Plot({ definition: d, answer, panel, slots, title, onOpen }: PanelProps) {
  const money = useMoney({ panel, answer });
  const flow = d.measure === "flow";
  const missing = new Set(panel.missing_months);
  const lines = flow
    ? panel.series.map((one) => ({
        key: one.key,
        slot: { in: 1, out: 2 }[one.key] ?? 0,
        label: seriesName(d, one.key, one.name),
        values: one.values,
      }))
    : drawn(d, panel, slots);
  const series: PlotSeries[] = lines.map((one) => ({
    key: one.key,
    slot: one.slot,
    shape: one.slot === 0 || d.view === "line" ? "line" : "bar",
    values: one.values,
  }));
  const figures = (at: number) =>
    lines
      .filter((one) => one.values[at] !== null && (lines.length === 1 || one.values[at] !== 0))
      .map((one) => ({ ...one, text: money(one.values[at] ?? 0) }));
  return (
    <figure className="plot-chart">
      {(lines.length > 1 || d.split === "account") && (
        <Legend items={lines.map(({ key, slot, label }) => ({ key, slot, label }))} />
      )}
      <TimePlot
        name={`${title}, ${panel.currency}`}
        left={56}
        height={210}
        columns={answer.columns.map((column, at) => ({
          key: column,
          label: monthShort(column),
          spoken: `${monthLabel(column)}: ${figures(at).map((one) => `${one.label} ${one.text}`).join(", ") || "—"}`,
          missing: missing.has(column),
        }))}
        series={series}
        axis={(value) => formatShort(value, panel.currency)}
        tip={(at) => (
          <>
            <strong>{monthLabel(answer.columns[at])}</strong>
            <ul>
              {figures(at).map((one) => (
                <li key={one.key}>
                  <span className={`plot-swatch plot-s${one.slot}`} aria-hidden="true" />
                  {one.label}: {one.text}
                </li>
              ))}
            </ul>
          </>
        )}
        onPick={(at) => onOpen({ column: answer.columns[at] })}
      />
    </figure>
  );
}

function Ranked({ definition: d, answer, panel, onOpen }: PanelProps) {
  const money = useMoney({ panel, answer });
  const shown = panel.series.slice(0, RANKED);
  const more = panel.series.length - shown.length;
  return (
    <>
      <RankBars
        rows={shown.map((one) => ({
          key: one.key,
          label: seriesName(d, one.key, one.name),
          value: one.total_minor,
          text: money(one.total_minor),
        }))}
        onPick={(key) => onOpen({ series: panel.series.find((one) => one.key === key) })}
      />
      {more > 0 && (
        <p className="muted small">
          {plural(more, { one: "and # more in the table", other: "and # more in the table" })}
        </p>
      )}
    </>
  );
}

function Sparks({ definition: d, answer, panel, onOpen }: PanelProps) {
  const money = useMoney({ panel, answer });
  return (
    <>
      <ul className="sparks">
        {panel.series.map((one) => {
          const values = one.values.map((value) => value ?? 0);
          const at = values.indexOf(Math.max(...values));
          const last = values.length - 1;
          const latest = money(values[last]);
          const highest = money(values[at]);
          const month = monthLabel(answer.columns[last]);
          const peak = monthLabel(answer.columns[at]);
          return (
            <li key={one.key}>
              <button type="button" className="spark-open" onClick={() => onOpen({ series: one })}>
                <strong>{seriesName(d, one.key, one.name)}</strong>
                <Sparkline values={values} />
                <span className="small">{t({ message: `${latest} in ${month}`, comment: "Under a small line chart: the last month's figure" })}</span>
                <span className="small muted">{t({ message: `highest ${highest}, ${peak}`, comment: "Under a small line chart: the highest month's figure and which month" })}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="muted small"><Trans>Each line has its own scale.</Trans></p>
    </>
  );
}

function monthsOf(answer: ReportAnswer): string[] {
  const months: string[] = [];
  let [year, month] = answer.since.split("-").map(Number);
  const last = answer.until.slice(0, 7);
  for (let guard = 0; guard < 400; guard++) {
    const one = `${year}-${String(month).padStart(2, "0")}`;
    if (one > last) break;
    months.push(one);
    if (++month > 12) [year, month] = [year + 1, 1];
  }
  return months;
}

function Calendar({ answer, panel, title, onOpen }: PanelProps) {
  const money = useMoney({ panel, answer });
  const values = panel.series[0]?.values ?? [];
  const cuts = shadesFor(values.map((one) => one ?? 0), minorFactor(panel.currency));
  // Days with nothing in this currency are columns too: another panel's.
  const days = answer.columns
    .map((day, at) => ({ day, value: values[at] ?? 0 }))
    .filter((one) => one.value !== 0)
    .map((one) => ({ ...one, spoken: `${formatDate(one.day)}: ${money(one.value)}` }));
  const over = listText(cuts.map((cut) => formatShort(cut, panel.currency)));
  return (
    <>
      <DayCalendar
        name={`${title}, ${panel.currency}`}
        months={monthsOf(answer)}
        days={days}
        cuts={cuts}
        onPick={(day) => onOpen({ column: day })}
      />
      {cuts.length > 0 && (
        <p className="muted small">
          <Trans>Darker is more: over {over} in a day.</Trans>
        </p>
      )}
    </>
  );
}

/** A row per month or day, a column per series, and the totals under them. */
function ColumnTable({ definition: d, answer, panel, onOpen }: PanelProps) {
  const money = useMoney({ panel, answer });
  const { sort, direction, onSort } = useSort<string>("column", d.by === "day" ? "desc" : "asc");
  const rows = answer.columns
    .map((column, at) => ({ column, at }))
    .filter(({ at }) => d.by !== "day" || panel.series.some((one) => one.values[at]));
  const sorted = sortRows(rows, sort, direction, (row, key) =>
    key === "column" ? row.column : (panel.series.find((one) => `s:${one.key}` === key)?.values[row.at] ?? null),
  );
  const missing = new Set(panel.missing_months);
  const totals = d.measure !== "balance";
  return (
    <div className="matrix-scroll">
      <table className="report-view-table">
        <thead>
          <tr>
            <SortHeading label={DIMENSION_WORDS[d.by]} column="column" sort={sort} direction={direction} onSort={onSort} />
            {panel.series.map((one) => (
              <SortHeading
                key={one.key}
                label={seriesName(d, one.key, one.name)}
                column={`s:${one.key}`}
                sort={sort}
                direction={direction}
                onSort={onSort}
                align="right"
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map(({ column, at }) => (
            <tr key={column}>
              <th scope="row">{columnName(column)}</th>
              {panel.series.map((one) => {
                const value = one.values[at];
                return (
                  <td key={one.key} className="amount">
                    {value === null || missing.has(column) ? (
                      <span className="muted">—</span>
                    ) : (
                      <Open
                        text={money(value)}
                        zero={value === 0}
                        label={`${seriesName(d, one.key, one.name)}, ${columnName(column)}`}
                        onOpen={() => onOpen({ series: one, column })}
                      />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
        {totals && (
          <tfoot>
            <tr>
              <th scope="row"><Trans comment="Row heading on a report's table: noun, the sum of the rows above">Total</Trans></th>
              {panel.series.map((one) => (
                <td key={one.key} className="amount">
                  <Open
                    text={money(one.total_minor)}
                    zero={one.total_minor === 0}
                    label={seriesName(d, one.key, one.name)}
                    onOpen={() => onOpen({ series: one })}
                  />
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

type RankColumn = "server" | "name" | "amount" | "share" | "count";

/** A row per category, group, payee or account, with its share of the total. */
function RankTable({ definition: d, answer, panel, title, onOpen }: PanelProps) {
  const money = useMoney({ panel, answer });
  const { sort, direction, onSort } = useSort<RankColumn>("server");
  // A share of a total that refunds took below zero, or of income less
  // spending, says nothing: no column then.
  const shares = d.measure !== "net" && panel.total_minor > 0;
  const rows = sortRows(panel.series, sort, direction, (one, key) => {
    if (key === "name") return seriesName(d, one.key, one.name);
    if (key === "count") return one.count;
    return key === "server" ? null : one.total_minor;
  });
  const heading = (label: string, column: RankColumn, right = true) => (
    <SortHeading label={label} column={column} sort={sort} direction={direction} onSort={onSort} align={right ? "right" : undefined} />
  );
  const percent = numberFormat({ style: "percent", maximumFractionDigits: 1 });
  return (
    <div className="matrix-scroll">
      <table className="report-view-table">
        <thead>
          <tr>
            {heading(DIMENSION_WORDS[d.by], "name", false)}
            {heading(t({ message: "Amount", comment: "Column heading on a report's table: noun, a sum of money. See GLOSSARY.md" }), "amount")}
            {shares && heading(t({ message: "Share", comment: "Column heading on a report's table: noun, the part of the total, in percent" }), "share")}
            {heading(t({ message: "Transactions", comment: "Column heading on a report's table: how many. See GLOSSARY.md" }), "count")}
          </tr>
        </thead>
        <tbody>
          {rows.map((one) => {
            const name = seriesName(d, one.key, one.name);
            return (
              <tr key={one.key}>
                <th scope="row">{name}</th>
                <td className="amount">
                  <Open text={money(one.total_minor)} zero={one.total_minor === 0} label={name} onOpen={() => onOpen({ series: one })} />
                </td>
                {shares && <td className="amount">{percent.format(one.total_minor / panel.total_minor)}</td>}
                <td className="amount">{formatCount(one.count)}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row"><Trans comment="Row heading on a report's table: noun, the sum of the rows above">Total</Trans></th>
            <td className="amount">
              <Open text={money(panel.total_minor)} zero={panel.total_minor === 0} label={title} onOpen={() => onOpen({})} />
            </td>
            {shares && <td />}
            <td className="amount">{formatCount(panel.count)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
