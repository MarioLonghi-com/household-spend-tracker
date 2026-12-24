/**
 * Teaching the app how to read one bank's statement (#79).
 *
 * The person holding a file the app read wrongly is shown the file as the
 * reader sees it -- rows and columns, before any meaning -- and points: this
 * row is the header, this column is the date, that one is money out. Every
 * choice is sent back to the server, which reads the whole file that way and
 * answers with the first rows as transactions, so they see their own
 * statement come out right before anything is saved.
 *
 * Nothing here writes to the register, and nothing is staged: the lesson
 * route is read-only. Saving keeps the format; the Import screen then reads
 * the file again with it, through the ordinary preview.
 */

import { useEffect, useRef, useState } from "react";
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { api } from "../lib/api";
import { formatDate } from "../lib/locale";
import { noticeText } from "../lib/noticeMessages";
import type {
  Account,
  FormatRole,
  FormatSpec,
  Household,
  StateMeaning,
  StatementFormat,
  StatementLesson,
} from "../lib/types";
import { Field, Panel, Problem } from "./bits";

/** The roles a column can be given, in the order the picker lists them. */
const ROLES: FormatRole[] = [
  "date",
  "payee",
  "memo",
  "amount",
  "outflow",
  "inflow",
  "direction",
  "balance",
  "reference",
  "state",
  "currency",
  "fee",
];

export function roleLabel(role: FormatRole): string {
  switch (role) {
    case "date":
      return t({ message: "Date", comment: "Teaching a statement format: what a column of the bank's file is. The date of each transaction" });
    case "payee":
      return t({ message: "Description", comment: "Teaching a statement format: a column of the bank's file holding the text that becomes the payee" });
    case "memo":
      return t({ message: "Memo", comment: "Teaching a statement format: what a column of the bank's file is. A second line of text kept as the transaction's note" });
    case "amount":
      return t({ message: "Amount", comment: "Teaching a statement format: a column of the bank's file holding every amount, in and out" });
    case "outflow":
      return t({ message: "Money out", comment: "Teaching a statement format: what a column of the bank's file is. A column holding only payments" });
    case "inflow":
      return t({ message: "Money in", comment: "Teaching a statement format: what a column of the bank's file is. A column holding only money received" });
    case "direction":
      return t({ message: "In or out", comment: "Teaching a statement format: a column whose word says whether the amount came in or went out" });
    case "balance":
      return t({ message: "Balance", comment: "Teaching a statement format: what a column of the bank's file is. The running balance after each transaction" });
    case "reference":
      return t({ message: "Reference", comment: "Teaching a statement format: what a column of the bank's file is. The bank's own id for each transaction" });
    case "state":
      return t({ message: "Status", comment: "Teaching a statement format: a column saying whether each transaction completed, is pending or was reversed" });
    case "currency":
      return t({ message: "Currency", comment: "Teaching a statement format: what a column of the bank's file is. The currency code of each amount" });
    case "fee":
      return t({ message: "Fee", comment: "Teaching a statement format: what a column of the bank's file is. What the bank charged on top of the amount" });
    default:
      return role;
  }
}

/** Why a format cannot be used yet, as something to do next. */
function whatIsMissing(invalid: { reason: string; field: string }): string {
  switch (invalid.reason) {
    case "no_date":
      return t`Say which column is the date.`;
    case "money_shape":
      return t`Say which column is the amount, or which columns are money out and money in.`;
    case "direction":
      return t`Say which words of the in-or-out column mean money out.`;
    case "column_twice":
      return t`One column has two jobs that cannot share a column. Give each its own.`;
    case "headers_not_in_file":
    case "headers":
      return t`Pick the row that holds the column names.`;
    default:
      return t`This cannot be read yet (${invalid.reason}).`;
  }
}

/** `spec` with `role` given to the column called `header`, or taken from it. */
export function withRole(spec: FormatSpec, header: string, role: FormatRole | ""): FormatSpec {
  const columns: Partial<Record<FormatRole, string>> = {};
  for (const [was, name] of Object.entries(spec.columns) as [FormatRole, string][]) {
    // A column has one job, and a job has one column.
    if (name !== header && was !== role) columns[was] = name;
  }
  if (role) columns[role] = header;
  // One signed column, or money out and money in: choosing one shape lets go
  // of the other, so the person is never asked to undo a choice by hand.
  if (role === "amount") {
    delete columns.outflow;
    delete columns.inflow;
  }
  if (role === "outflow" || role === "inflow") {
    delete columns.amount;
    delete columns.direction;
  }
  const next: FormatSpec = { ...spec, columns };
  if (!columns.direction) delete next.direction;
  if (!columns.state) delete next.states;
  return next;
}

export function TeachFormat({
  household,
  account,
  file,
  pasted,
  reading,
  formats,
  onClose,
  onSaved,
}: {
  household: Household;
  account: Account;
  /** The file in this browser's memory; nothing keeps it on the server. */
  file: File | null;
  pasted: string;
  /** The taught format the preview was read with, when it was. */
  reading: { format_id: string } | null;
  formats: StatementFormat[];
  onClose: () => void;
  onSaved: (format: StatementFormat) => void;
}) {
  const was = formats.find((one) => one.id === reading?.format_id) ?? null;
  const [lesson, setLesson] = useState<StatementLesson | null>(null);
  const [spec, setSpec] = useState<FormatSpec | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [target, setTarget] = useState<string>(was ? was.id : "new");
  const [link, setLink] = useState(true);
  const [saving, setSaving] = useState(false);
  const asked = useRef(0);
  //: What the person has chosen for themselves, and is not to be overruled:
  //: both, for a format being taught again, which was somebody's choice.
  const chose = useRef({ date: Boolean(was), decimal: Boolean(was) });

  async function ask(next: FormatSpec | null, headerRow?: number) {
    const mine = ++asked.current;
    setBusy(true);
    const form = new FormData();
    form.set("account_id", account.id);
    if (file) form.set("file", file);
    else form.set("pasted", pasted);
    if (next) form.set("spec", JSON.stringify(next));
    if (headerRow !== undefined) form.set("header_row", String(headerRow));
    try {
      let found = await api.upload<StatementLesson>(
        `/households/${household.id}/imports/lesson`,
        form,
      );
      if (asked.current !== mine) return;
      // The columns themselves say how they are written, and until the
      // person has chosen otherwise that is believed: the separator guessed
      // for the column the app picked reads another column's -8,40 as -840.
      const better: Partial<FormatSpec> = {};
      const says = found.suggested ?? {};
      if (!chose.current.date && says.date_format && says.date_format !== found.spec.date_format) {
        better.date_format = says.date_format;
      }
      if (
        !chose.current.decimal &&
        says.decimal_separator &&
        says.decimal_separator !== found.spec.decimal_separator
      ) {
        better.decimal_separator = says.decimal_separator;
      }
      if (Object.keys(better).length > 0) {
        form.set("spec", JSON.stringify({ ...found.spec, ...better }));
        form.delete("header_row");
        found = await api.upload<StatementLesson>(`/households/${household.id}/imports/lesson`, form);
        if (asked.current !== mine) return;
      }
      // A status column was just chosen and nobody has said what its words
      // mean: start from what the app would have made of each, written into
      // the format, so a word the bank invents later is held rather than read.
      if (found.spec.columns.state && !found.spec.states && found.state_values.length > 0) {
        const states: Record<StateMeaning, string[]> = { happened: [], did_not_happen: [], not_yet: [] };
        for (const one of found.state_values) states[one.meaning].push(one.value);
        form.set("spec", JSON.stringify({ ...found.spec, states }));
        form.delete("header_row");
        found = await api.upload<StatementLesson>(`/households/${household.id}/imports/lesson`, form);
        if (asked.current !== mine) return;
      }
      setLesson(found);
      setSpec(found.spec);
      setError(null);
    } catch (problem) {
      if (asked.current === mine) setError(problem);
    } finally {
      if (asked.current === mine) setBusy(false);
    }
  }

  useEffect(() => {
    void ask(was ? was.spec : null);
    // Once, for the file this panel was opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function change(next: FormatSpec) {
    setSpec(next);
    void ask(next);
  }

  async function save() {
    if (!spec) return;
    setSaving(true);
    try {
      const body = { spec, account_id: link ? account.id : null };
      const saved =
        target === "new"
          ? await api.post<StatementFormat>(`/households/${household.id}/statement-formats`, {
              ...body,
              name,
            })
          : await api.post<StatementFormat>(
              `/households/${household.id}/statement-formats/${target}/versions`,
              body,
            );
      onSaved(saved);
    } catch (problem) {
      setError(problem);
    } finally {
      setSaving(false);
    }
  }

  const title = t({ message: "Teach this file", comment: "Title of the panel where a person shows the app how to read a bank statement it read wrongly" });
  if (!lesson || !spec) {
    return (
      <Panel title={title} onClose={onClose} wide config>
        <Problem error={error} />
        {!error && (
          <p className="muted">
            <Trans>Opening the file…</Trans>
          </p>
        )}
      </Panel>
    );
  }

  const header = lesson.rows[lesson.header_row] ?? [];
  const width = lesson.rows.reduce((most, row) => Math.max(most, row.length), 0);
  const roleOf = (name: string): FormatRole | "" =>
    (Object.entries(spec.columns) as [FormatRole, string][]).find(([, column]) => column === name)?.[0] ?? "";
  const states = spec.states;
  const meaningOf = (value: string, fallback: StateMeaning): StateMeaning =>
    states
      ? ((Object.keys(states) as StateMeaning[]).find((meaning) => states[meaning].includes(value)) ?? fallback)
      : fallback;
  const total = lesson.readable + lesson.problems;
  const canSave = !lesson.invalid && lesson.readable > 0 && (target !== "new" || name.trim() !== "");

  return (
    <Panel title={title} onClose={onClose} wide config dirty>
      <p className="muted small">
        <Trans>
          This is the file as the app sees it. Say which row holds the column names and what each
          column is. Nothing is imported here: the reading below shows what your choices make of
          the file.
        </Trans>
      </p>
      <Problem error={error} />

      <h3>
        <Trans comment="Teaching a statement format: first step, heading over the bank's file shown as a table">1. The file</Trans>
      </h3>
      <div className="table-scroll" style={{ maxHeight: 320 }}>
        <table className="teach-file small">
          <thead>
            <tr>
              <th scope="col">
                <Trans comment="Column heading, teaching a statement format: radio buttons picking the row that holds the column names">Names</Trans>
              </th>
              {Array.from({ length: width }, (_, at) => {
                const name = (header[at] ?? "").trim();
                return (
                  <th key={at} scope="col">
                    {name ? (
                      <select
                        aria-label={t`What the column ${name} is`}
                        value={roleOf(name)}
                        onChange={(event) =>
                          change(withRole(spec, name, event.target.value as FormatRole | ""))
                        }
                      >
                        <option value="">
                          {t({ message: "Not used", comment: "Teaching a statement format: this column of the bank's file is ignored" })}
                        </option>
                        {ROLES.map((role) => (
                          <option key={role} value={role}>
                            {roleLabel(role)}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {lesson.rows.map((row, at) => (
              <tr
                key={at}
                className={at === lesson.header_row ? "teach-header" : at < lesson.header_row ? "muted" : undefined}
              >
                <td>
                  <input
                    type="radio"
                    name="teach-header-row"
                    aria-label={t`Row ${at + 1} holds the column names`}
                    checked={at === lesson.header_row}
                    onChange={() => void ask(null, at)}
                  />
                </td>
                {Array.from({ length: width }, (_, cell) => (
                  <td key={cell} className="mono">
                    {row[cell] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lesson.row_count > lesson.rows.length && (
        <p className="muted small">
          {t`Showing the first ${lesson.rows.length} of ${lesson.row_count} rows. The reading below is of the whole file.`}
        </p>
      )}

      <h3>
        <Trans>2. How it is written</Trans>
      </h3>
      <div className="row" style={{ alignItems: "flex-start", gap: 24, flexWrap: "wrap" }}>
        {lesson.date_formats.length > 0 && (
          <fieldset className="teach-words">
            <legend>
              <Trans comment="Teaching a statement format: heading over the choice of how the file's dates are read">The dates</Trans>
            </legend>
            {lesson.date_formats.map((one) => (
              <label key={one.format} className="teach-word">
                <input
                  type="radio"
                  name="teach-date-format"
                  checked={spec.date_format === one.format}
                  onChange={() => {
                    chose.current.date = true;
                    change({ ...spec, date_format: one.format });
                  }}
                />
                <span>
                  <span className="mono">{one.text}</span>{" "}
                  {t({ message: `is ${formatDate(one.date)}`, comment: "After a date as the bank wrote it, how the app reads it. Example: 03-02-2026 is 3 February 2026" })}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <Field label={t`The amounts are written like`}>
          <select
            value={spec.decimal_separator}
            onChange={(event) => {
              chose.current.decimal = true;
              change({ ...spec, decimal_separator: event.target.value });
            }}
          >
            <option value=".">1,234.56</option>
            <option value=",">1.234,56</option>
          </select>
        </Field>
        <label className="check">
          <input
            type="checkbox"
            checked={Boolean(spec.invert_amounts)}
            onChange={(event) => change({ ...spec, invert_amounts: event.target.checked })}
          />
          <span>
            <Trans>Spending is written as a positive amount, as on a card bill</Trans>
          </span>
        </label>
      </div>

      {spec.columns.direction && (
        <fieldset className="teach-words">
          <legend>{t`What the words in ${spec.columns.direction} mean`}</legend>
          {lesson.direction_values.map((one) => {
            const out = spec.direction?.out ?? [];
            const into = spec.direction?.in ?? [];
            const now = out.includes(one.value) ? "out" : into.includes(one.value) ? "in" : "";
            return (
              <label key={one.value} className="teach-word">
                <span className="mono">
                  {one.value} <span className="muted">({one.rows})</span>
                </span>
                <select
                  value={now}
                  onChange={(event) => {
                    const without = (words: string[]) => words.filter((word) => word !== one.value);
                    const next = { out: without(out), in: without(into) };
                    if (event.target.value === "out") next.out.push(one.value);
                    if (event.target.value === "in") next.in.push(one.value);
                    change({ ...spec, direction: next });
                  }}
                >
                  <option value="">{t({ message: "Not said yet", comment: "Teaching a statement format: nobody has said yet whether this word of the bank's means money in or money out" })}</option>
                  <option value="out">{roleLabel("outflow")}</option>
                  <option value="in">{roleLabel("inflow")}</option>
                </select>
              </label>
            );
          })}
        </fieldset>
      )}

      {spec.columns.state && lesson.state_values.length > 0 && (
        <fieldset className="teach-words">
          <legend>{t`What the words in ${spec.columns.state} mean`}</legend>
          {lesson.state_values.map((one) => (
            <label key={one.value} className="teach-word">
              <span className="mono">
                {one.value} <span className="muted">({one.rows})</span>
              </span>
              <select
                value={meaningOf(one.value, one.meaning)}
                onChange={(event) => {
                  const next: Record<StateMeaning, string[]> = { happened: [], did_not_happen: [], not_yet: [] };
                  for (const each of lesson.state_values) {
                    const meaning =
                      each.value === one.value
                        ? (event.target.value as StateMeaning)
                        : meaningOf(each.value, each.meaning);
                    next[meaning].push(each.value);
                  }
                  change({ ...spec, states: next });
                }}
              >
                <option value="happened">{t({ message: "It happened", comment: "Teaching a statement format: this status word of the bank's means the transaction completed" })}</option>
                <option value="did_not_happen">{t({ message: "It did not happen", comment: "Teaching a statement format: this status word means the transaction was declined or reversed" })}</option>
                <option value="not_yet">{t({ message: "Not yet", comment: "Teaching a statement format: this status word of the bank's means the transaction is still pending" })}</option>
              </select>
            </label>
          ))}
          <p className="muted small">
            <Trans>
              A word that is not in this list, in a later file, holds its row back for you to look
              at. It is not imported.
            </Trans>
          </p>
        </fieldset>
      )}

      <h3>
        <Trans>3. What that makes of the file</Trans>
      </h3>
      {lesson.invalid ? (
        <div className="banner warn">{whatIsMissing(lesson.invalid)}</div>
      ) : (
        <>
          <p className={lesson.readable === 0 ? "banner warn" : "small"} aria-live="polite">
            {t({ message: plural(total, { one: `${lesson.readable} of ${total} row reads as a transaction.`, other: `${lesson.readable} of ${total} rows read as transactions.` }), comment: "Teaching a statement format: how many rows of the bank's file the chosen reading turns into transactions" })}
            {busy ? ` ${t({ message: "Reading again…", comment: "Teaching a statement format: shown while the file is read again after a choice changed" })}` : ""}
          </p>
          <div className="table-scroll" style={{ maxHeight: 280 }}>
            <table className="small">
              <thead>
                <tr>
                  <th scope="col">{t({ message: "Line", comment: "Column heading: the line number in the statement file" })}</th>
                  <th scope="col">{roleLabel("date")}</th>
                  <th scope="col">{roleLabel("payee")}</th>
                  <th scope="col" className="amount">{roleLabel("amount")}</th>
                  <th scope="col">{t({ message: "Not read, because", comment: "Column heading while teaching a statement format: why a row of the file was not read as a transaction" })}</th>
                </tr>
              </thead>
              <tbody>
                {lesson.result.map((row) => (
                  <tr key={row.line_no} className={row.problem ? "muted" : undefined}>
                    <td>{row.line_no}</td>
                    <td>{row.date ? formatDate(row.date) : ""}</td>
                    <td>{row.payee ?? ""}</td>
                    <td className="amount mono">{row.amount ?? ""}</td>
                    <td>
                      {row.problem
                        ? noticeText(row.problem, lesson.problem_codes?.[String(row.line_no)])
                        : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h3>
        <Trans comment="Teaching a statement format: last step, heading over saving the format. Verb, save it">4. Keep it</Trans>
      </h3>
      {formats.length > 0 && (
        <Field label={t({ message: "Save as", comment: "Teaching a statement format: label of the choice between a new format and a new version of one" })}>
          <select value={target} onChange={(event) => setTarget(event.target.value)}>
            <option value="new">{t({ message: "A new format", comment: "Teaching a statement format: save what was taught under a new name, rather than as a new version of an existing format" })}</option>
            {formats.map((one) => (
              <option key={one.id} value={one.id}>
                {t`A new version of ${one.name}`}
              </option>
            ))}
          </select>
        </Field>
      )}
      {target === "new" && (
        <Field label={t`Name, such as the bank and the kind of export`}>
          <input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
        </Field>
      )}
      <label className="check">
        <input type="checkbox" checked={link} onChange={(event) => setLink(event.target.checked)} />
        <span>{t`Read ${account.name}'s statements with this format first`}</span>
      </label>
      <p className="muted small">
        <Trans>
          The format holds the column names and your choices. It holds no line of this statement.
          The next file with these column names is read this way, with nothing typed.
        </Trans>
      </p>
      <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
        <button onClick={onClose}>
          <Trans>Cancel</Trans>
        </button>
        <button className="primary" disabled={!canSave || saving || busy} onClick={() => void save()}>
          <Trans>Save and read the file again</Trans>
        </button>
      </div>
    </Panel>
  );
}
