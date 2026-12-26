/**
 * The report builder: one report, with its settings beside it (#511).
 *
 * It opens on a report that exists -- built in or saved -- and every setting
 * changes what is on screen at once, so there is no "run". A setting offers
 * only what the server answers (`reports/definition.ts`). What is changed and
 * not saved says so, and Revert goes back.
 *
 * Saved is a question and never a figure; "The saved definition" shows all
 * there is.
 */

import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLingui } from "@lingui/react";
import { Dialog, Field, Problem, Toasts, useToasts } from "../../components/bits";
import { GroupedPicker, type PickerGroup } from "../../components/GroupedPicker";
import { accountGroups } from "../../components/accountGroups";
import { RatesAsOf } from "../../components/RatesAsOf";
import { HelpMark } from "../../help/HelpMark";
import { api } from "../../lib/api";
import { refreshHousehold } from "../../lib/ledgerListener";
import { compareNames } from "../../lib/locale";
import type { Account, CategoryGroup, Household, Payee } from "../../lib/types";
import {
  change,
  dimensionsFor,
  filterOf,
  sameDefinition,
  shapeOf,
  splitsFor,
  ticksOf,
} from "../../reports/definition";
import { ReportView } from "../../reports/ReportView";
import { reportsPath, useCatalogue, useRun, useSavedReports } from "../../reports/queries";
import type {
  ClearedState,
  DashboardTiles,
  Definition,
  RangePreset,
  ReportCatalogue,
  SavedReport,
  Split,
} from "../../reports/types";
import {
  CLEARED_WORDS,
  datesText,
  DIMENSION_WORDS,
  MEASURE_WORDS,
  RANGE_WORDS,
  reportName,
  splitWord,
  VIEW_WORDS,
} from "../../reports/words";
import type { RegisterPreset } from "../Register";
import { RatesUsed } from "./IncomeExpense";

export function ReportBuilder({
  household,
  report,
  onOpenReport,
  onBack,
  onOpenRegister,
  onOpenExchangeRates,
}: {
  household: Household;
  /** `builtin:<key>` or `saved:<id>`. */
  report: string;
  onOpenReport: (report: string) => void;
  onBack: () => void;
  onOpenRegister: (preset: RegisterPreset) => void;
  onOpenExchangeRates: () => void;
}) {
  useLingui();
  const catalogue = useCatalogue(household);
  const saved = useSavedReports(household);
  const own = saved.data?.find((one) => `saved:${one.id}` === report);
  const builtIn = catalogue.data?.built_in.find((one) => `builtin:${one.key}` === report);
  const start = own?.definition ?? builtIn?.definition;
  const name = reportName(report, own?.name);

  return (
    <>
      <nav className="crumbs" aria-label={t`Where you are`}>
        <button type="button" className="link" onClick={onBack}>
          <Trans comment="Button on the Reports screen. See GLOSSARY.md">Reports</Trans>
        </button>
        <span aria-hidden="true">›</span>
        <span>{name}</span>
      </nav>
      <Problem error={catalogue.error ?? saved.error} />
      {catalogue.data && start ? (
        <Builder
          key={report}
          household={household}
          report={report}
          name={name}
          own={own}
          start={start}
          catalogue={catalogue.data}
          onOpenReport={onOpenReport}
          onOpenRegister={onOpenRegister}
          onOpenExchangeRates={onOpenExchangeRates}
        />
      ) : catalogue.data && saved.data ? (
        <p className="muted"><Trans>That report does not exist.</Trans></p>
      ) : (
        <p className="muted"><Trans comment="Text on the app's menu and frame">Loading…</Trans></p>
      )}
    </>
  );
}

function Builder({
  household,
  report,
  name,
  own,
  start,
  catalogue,
  onOpenReport,
  onOpenRegister,
  onOpenExchangeRates,
}: {
  household: Household;
  report: string;
  name: string;
  /** Set for a report the household saved; a built-in cannot be saved over. */
  own: SavedReport | undefined;
  start: Definition;
  catalogue: ReportCatalogue;
  onOpenReport: (report: string) => void;
  onOpenRegister: (preset: RegisterPreset) => void;
  onOpenExchangeRates: () => void;
}) {
  const client = useQueryClient();
  const toasts = useToasts();
  // Unsaved changes outlive a look at Transactions. Kept with the ledger's
  // other answers, so they go when the person signed in does.
  const draftKey = useMemo(() => ["report-draft", household.id, report], [household.id, report]);
  const [draft, setDraft] = useState<Definition>(() => client.getQueryData<Definition>(draftKey) ?? start);
  //: What the edits are compared with: the report as it was when they began.
  const [base, setBase] = useState(start);
  //: The revision the edits began from: somebody else's save in between is refused.
  const [revision, setRevision] = useState(own?.revision ?? 0);
  const [asTable, setAsTable] = useState(false);
  const [naming, setNaming] = useState(false);
  const dirty = !sameDefinition(draft, base);

  // Saved by somebody else, or undone in History, while this was open. With
  // nothing changed here, show it; with changes, keep them and let Save be
  // refused, which says so.
  useEffect(() => {
    if (dirty || !own || own.revision === revision) return;
    setBase(start);
    setDraft(start);
    setRevision(own.revision);
  }, [dirty, own, revision, start]);

  useEffect(() => {
    if (dirty) client.setQueryData(draftKey, draft);
    else client.removeQueries({ queryKey: draftKey, exact: true });
  }, [client, draftKey, draft, dirty]);

  const ask = dirty ? { definition: draft } : { report };
  const run = useRun(household, [ask]);
  const result = run.data?.[0];
  // The definition the figures on screen are of: the last one, while the next arrives.
  const drawnAs = result?.definition ?? null;

  const set = (next: Partial<Definition>) => setDraft((was) => change(catalogue.shapes, was, next, catalogue.limits.days));

  const kept = (row: SavedReport) => {
    client.setQueryData<SavedReport[]>(["saved-reports", household.id], (was) => [
      ...(was ?? []).filter((one) => one.id !== row.id),
      row,
    ]);
    void refreshHousehold(client, household.id);
  };
  const save = useMutation({
    mutationFn: () =>
      api.put<SavedReport>(reportsPath(household, `saved/${own!.id}`), { revision, definition: draft }),
    onSuccess: (row) => {
      kept(row);
      setRevision(row.revision);
      setBase(row.definition);
      setDraft(row.definition);
      toasts.say(t`Saved.`);
    },
  });
  const pin = useMutation({
    mutationFn: async () => {
      const path = reportsPath(household, "dashboard");
      const now = await api.get<DashboardTiles>(path);
      if (now.tiles.some((one) => one.report === report)) return false;
      await api.put<DashboardTiles>(path, {
        revision: now.revision,
        tiles: [...now.tiles, { report, span: 2 }],
      });
      return true;
    },
    onSuccess: (added) => {
      toasts.say(added ? t`Added at the end of the dashboard.` : t`It is already on the dashboard.`);
      void refreshHousehold(client, household.id);
    },
  });

  const flips = drawnAs && !["table", "number", "count"].includes(drawnAs.view);

  return (
    <>
      <div className="dash-head">
        <div className="screen-title">
          <h1>{name}</h1>
          <HelpMark />
          {dirty && <span className="badge-unsaved"><Trans comment="Beside a report's name: it has changes nobody has saved">Not saved</Trans></span>}
        </div>
        <div className="dash-actions">
          {own && (
            <button type="button" className="primary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
              <Trans comment="Button on the report builder: verb, saves over the report">Save</Trans>
            </button>
          )}
          <button type="button" className={own ? undefined : "primary"} onClick={() => setNaming(true)}>
            <Trans comment="Button on the report builder: verb, saves as a new report under a name">Save as…</Trans>
          </button>
          <button
            type="button"
            disabled={!dirty}
            onClick={() => {
              setBase(start);
              setDraft(start);
              setRevision(own?.revision ?? 0);
              save.reset();
            }}
          >
            <Trans comment="Button on the report builder: verb, throws the unsaved changes away">Revert</Trans>
          </button>
          <button
            type="button"
            disabled={dirty || pin.isPending}
            title={dirty ? t`Save the report first: a tile shows what is saved.` : undefined}
            onClick={() => pin.mutate()}
          >
            <Trans comment="Button on the report builder: puts this report on the Dashboard as a tile">Add to dashboard</Trans>
          </button>
        </div>
      </div>

      <Problem error={save.error ?? pin.error ?? run.error} />

      <div className="build">
        <Settings household={household} definition={draft} catalogue={catalogue} set={set} />
        <section className="tile build-answer" aria-label={name} aria-busy={run.isPlaceholderData}>
          {result?.answer && drawnAs ? (
            <>
              <header>
                <span className="muted small">{datesText(result.answer.since, result.answer.until)}</span>
                {flips && (
                  <button type="button" className="link" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>
                    {asTable
                      ? t({ message: "Chart", comment: "Button on a report: show the chart instead of the table of its figures" })
                      : t({ message: "Table", comment: "Report builder, how a report is drawn, and the button that shows a chart's figures: noun" })}
                  </button>
                )}
              </header>
              {result.answer.rates_status && (
                <RatesAsOf status={result.answer.rates_status} onOpen={onOpenExchangeRates} />
              )}
              <ReportView
                household={household}
                ask={{ definition: drawnAs }}
                title={name}
                definition={drawnAs}
                answer={result.answer}
                asTable={asTable}
                onOpenRegister={onOpenRegister}
              />
              <p className="muted small"><Trans>Click any bar or figure for the transactions behind it.</Trans></p>
              {result.answer.converted && result.answer.rates_used.length > 0 && (
                <RatesUsed
                  rates={result.answer.rates_used}
                  policy={result.answer.rate_source?.policy ?? null}
                  base={household.base_currency}
                />
              )}
            </>
          ) : run.error ? null : (
            <p className="muted"><Trans comment="Text on the app's menu and frame">Loading…</Trans></p>
          )}
        </section>
      </div>

      <details className="build-definition">
        <summary><Trans>The saved definition</Trans></summary>
        <p className="muted small">
          <Trans>This is all that is stored: the question, never the figures. A program with a key to this household can write one too.</Trans>
        </p>
        <pre>{JSON.stringify(draft, null, 2)}</pre>
        {own && !dirty && (
          <a href={`/api${reportsPath(household, `saved/${own.id}/file`)}`} download={`${own.name}.json`}>
            <Trans>Download it as a file</Trans>
          </a>
        )}
      </details>

      {naming && (
        <NameReport
          title={t`Save this report`}
          start={own || !builtInChanged(report, dirty) ? name : ""}
          save={(called) => api.post<SavedReport>(reportsPath(household, "saved"), { name: called, definition: draft })}
          onSaved={(row) => {
            setNaming(false);
            kept(row);
            client.removeQueries({ queryKey: draftKey, exact: true });
            onOpenReport(`saved:${row.id}`);
          }}
          onClose={() => setNaming(false)}
        />
      )}
      <Toasts items={toasts.items} onDone={toasts.dismiss} />
    </>
  );
}

/** A changed built-in is not that report any more, so it gets no name for free. */
function builtInChanged(report: string, dirty: boolean): boolean {
  return dirty && report.startsWith("builtin:");
}

/** Asks what to call a report, and keeps the question open if it is refused. */
export function NameReport({
  title,
  start,
  save,
  onSaved,
  onClose,
}: {
  title: string;
  start: string;
  save: (name: string) => Promise<SavedReport>;
  onSaved: (row: SavedReport) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(start);
  const saving = useMutation({ mutationFn: save, onSuccess: onSaved });
  return (
    <Dialog title={title} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) saving.mutate(name.trim());
        }}
      >
        <Problem error={saving.error} />
        <Field label={t({ message: "Name", comment: "Label of a form field on the report builder: what the report is called" })}>
          <input value={name} maxLength={120} autoFocus onChange={(event) => setName(event.target.value)} />
        </Field>
        <div className="dialog-actions">
          <button type="submit" className="primary" disabled={!name.trim() || saving.isPending}>
            <Trans comment="Button that saves a report under the name just typed">Save report</Trans>
          </button>
          <button type="button" onClick={onClose}>
            <Trans comment="Button that closes a question without saving: verb">Cancel</Trans>
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** One dropdown of the settings, left out when there is nothing to choose. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (next: T) => void;
}) {
  if (options.length < 2) return null;
  return (
    <Field label={label}>
      <select value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((one) => (
          <option key={one.value} value={one.value}>{one.label}</option>
        ))}
      </select>
    </Field>
  );
}

const DATES = "dates";
const NO_SPLIT = "none";
const ANY = "any";

function Settings({
  household,
  definition: d,
  catalogue,
  set,
}: {
  household: Household;
  definition: Definition;
  catalogue: ReportCatalogue;
  set: (next: Partial<Definition>) => void;
}) {
  const accounts = useQuery({
    queryKey: ["accounts", household.id],
    queryFn: () => api.get<Account[]>(`/households/${household.id}/accounts`),
  });
  const categories = useQuery({
    queryKey: ["categories", household.id, false],
    queryFn: () => api.get<CategoryGroup[]>(`/households/${household.id}/categories`),
  });
  const payees = useQuery({
    queryKey: ["payees", household.id],
    queryFn: () => api.get<Payee[]>(`/households/${household.id}/payees`),
  });
  // Beside the figures on a wide window, folded over them on a narrow one.
  const [open, setOpen] = useState(() => window.matchMedia?.("(min-width: 1000px)").matches ?? true);

  const currencies = [...new Set((accounts.data ?? []).map((one) => one.currency))].sort();
  const base = household.base_currency;
  const groups = categories.data ?? [];
  const ticks = ticksOf(d.filters.categories, groups);
  const filter = (next: Partial<Definition["filters"]>) => set({ filters: { ...d.filters, ...next } });
  const flows = d.measure !== "balance";

  const payeeGroups: PickerGroup[] = useMemo(
    () => [
      {
        key: "payees",
        label: t({ message: "Payees", comment: "Heading over the list of payees in a filter. See GLOSSARY.md" }),
        items: (payees.data ?? [])
          .filter((one) => !one.transfer_account_id)
          .map((one) => ({ id: one.id, label: one.name }))
          .sort((a, b) => compareNames(a.label, b.label)),
      },
    ],
    [payees.data],
  );

  const preset = "preset" in d.range ? d.range.preset : null;
  const ranges = catalogue.ranges.filter((one) => !(d.by === "day" && one === "all"));

  return (
    <details className="build-settings" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><Trans comment="Heading over the report builder's settings: noun">Settings</Trans></summary>
      <div className="build-fields">
        <Choice
          label={t({ message: "Show", comment: "Label of a dropdown on the report builder: verb, what the report shows" })}
          value={d.measure}
          options={catalogue.measures.map((one) => ({ value: one, label: MEASURE_WORDS[one] }))}
          onChange={(measure) => set({ measure })}
        />
        <Choice
          label={t({ message: "For each", comment: "Label of a dropdown on the report builder: one bar or row for each of these" })}
          value={d.by}
          options={dimensionsFor(catalogue.shapes, d.measure).map((one) => ({ value: one, label: DIMENSION_WORDS[one] }))}
          onChange={(by) => set({ by })}
        />
        <Choice
          label={t({ message: "Split by", comment: "Label of a dropdown on the report builder: verb, divide each month's figure into these" })}
          value={d.split ?? NO_SPLIT}
          options={splitsFor(catalogue.shapes, d.measure, d.by).map((one) => ({ value: one ?? NO_SPLIT, label: splitWord(one) }))}
          onChange={(split) => set({ split: split === NO_SPLIT ? null : (split as Split) })}
        />
        <Choice
          label={t({ message: "Dates", comment: "Label of a dropdown on the report builder: noun, which period" })}
          value={preset ?? DATES}
          options={[
            ...ranges.map((one) => ({ value: one as RangePreset | typeof DATES, label: RANGE_WORDS[one] })),
            { value: DATES, label: t({ message: "Between two dates", comment: "Option on the report builder: choose the first and last day" }) },
          ]}
          onChange={(next) => set({ range: next === DATES ? thisYear() : { preset: next } })}
        />
        {!("preset" in d.range) && <TwoDates range={d.range} onChange={(range) => set({ range })} />}
        <Choice
          label={t({ message: "Currency", comment: "Label of a dropdown on the report builder: noun. See GLOSSARY.md" })}
          value={d.currency}
          options={[
            { value: "split", label: t({ message: "Each currency on its own", comment: "Option on the report builder: nothing is converted" }) },
            ...(currencies.some((one) => one !== base) || d.currency === "base"
              ? [{ value: "base", label: t({ message: `All, in ${base}`, comment: "Choice on the Income vs Expense report: every currency, converted into the household's base currency" }) }]
              : []),
            ...(currencies.length > 1 || !["split", "base"].includes(d.currency)
              ? [...new Set([...currencies, ...(["split", "base"].includes(d.currency) ? [] : [d.currency])])].map(onlyCurrency)
              : []),
          ]}
          onChange={(currency) => set({ currency })}
        />
        <Choice
          label={t({ message: "Shown as", comment: "Label of a dropdown on the report builder: which kind of chart or table" })}
          value={d.view}
          options={(shapeOf(catalogue.shapes, d)?.views ?? []).map((one) => ({ value: one, label: VIEW_WORDS[one] }))}
          onChange={(view) => set({ view })}
        />
        <Filter label={t({ message: "Only these accounts", comment: "Label of a filter on the report builder. See GLOSSARY.md" })}>
          <GroupedPicker
            label={t({ message: "All accounts", comment: "Text on a dropdown that picks several on the Income vs Expense report" })}
            groups={accountGroups(accounts.data ?? [], "type")}
            value={d.filters.accounts}
            onChange={(ids) => filter({ accounts: ids })}
          />
        </Filter>
        {flows && (
          <>
            <Filter label={t({ message: "Only these categories", comment: "Label of a filter on the report builder. See GLOSSARY.md" })}>
              <GroupedPicker
                label={t({ message: "All categories", comment: "Text on a dropdown that picks several on the Income vs Expense report" })}
                groups={groups.map((group) => ({
                  key: group.id,
                  label: group.name,
                  items: group.categories.map((one) => ({ id: one.id, label: one.name })),
                }))}
                value={ticks.ids}
                onChange={(ids, tick) =>
                  filter({ categories: filterOf(ids, tick ?? ticks.uncategorised, groups) })
                }
                extra={{
                  label: t({ message: "Uncategorised", comment: "Label on the Income vs Expense report: having no category. See GLOSSARY.md" }),
                  hint: t`(rows with no category yet)`,
                  checked: ticks.uncategorised,
                  onChange: (tick) => filter({ categories: filterOf(ticks.ids, tick, groups) }),
                }}
              />
            </Filter>
            <Filter label={t({ message: "Only these payees", comment: "Label of a filter on the report builder. See GLOSSARY.md" })}>
              <GroupedPicker
                label={t({ message: "All payees", comment: "Text on a dropdown that picks several on the report builder. See GLOSSARY.md" })}
                groups={payeeGroups}
                value={d.filters.payees}
                onChange={(ids) => filter({ payees: ids })}
              />
            </Filter>
            <Choice<ClearedState | typeof ANY>
              label={t({ message: "Only transactions that are", comment: "Label of a dropdown on the report builder, followed by a state: Uncleared, Cleared or Locked. See GLOSSARY.md" })}
              value={d.filters.cleared ?? ANY}
              options={[
                { value: ANY, label: t({ message: "In any state", comment: "Option on the report builder: uncleared, cleared and reconciled transactions alike" }) },
                ...catalogue.cleared.map((one) => ({ value: one, label: CLEARED_WORDS[one] })),
              ]}
              onChange={(cleared) => filter({ cleared: cleared === ANY ? null : cleared })}
            />
          </>
        )}
      </div>
    </details>
  );
}

function onlyCurrency(currency: string): { value: string; label: string } {
  return { value: currency, label: t({ message: `Only ${currency}`, comment: "Option on the report builder: accounts in this currency alone" }) };
}

function thisYear(): { since: string; until: string } {
  const year = new Date().getFullYear();
  return { since: `${year}-01-01`, until: `${year}-12-31` };
}

function Filter({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field" role="group" aria-label={label}>
      <span>{label}</span>
      {children}
    </div>
  );
}

/** Two dates that are only used once both are there and in order. */
function TwoDates({
  range,
  onChange,
}: {
  range: { since: string; until: string };
  onChange: (next: { since: string; until: string }) => void;
}) {
  const [typed, setTyped] = useState(range);
  const backwards = Boolean(typed.since && typed.until && typed.since > typed.until);
  const put = (next: { since: string; until: string }) => {
    setTyped(next);
    if (next.since && next.until && next.since <= next.until) onChange(next);
  };
  return (
    <div className="build-dates">
      <Field label={t({ message: "First day", comment: "Label of a date field on the report builder" })}>
        <input type="date" value={typed.since} onChange={(event) => put({ ...typed, since: event.target.value })} />
      </Field>
      <Field label={t({ message: "Last day", comment: "Label of a date field on the report builder" })}>
        <input type="date" value={typed.until} onChange={(event) => put({ ...typed, until: event.target.value })} />
      </Field>
      {backwards && <p className="small neg"><Trans>The last day is before the first one.</Trans></p>}
    </div>
  );
}
