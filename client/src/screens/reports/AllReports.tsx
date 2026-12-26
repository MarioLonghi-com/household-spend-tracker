/**
 * Every report there is: the ones the household saved, and the ones the app
 * comes with. The Dashboard is the section's own page; this is its list.
 */

import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLingui } from "@lingui/react";
import { Dialog, Problem, Toasts, useToasts } from "../../components/bits";
import { HelpMark } from "../../help/HelpMark";
import { api } from "../../lib/api";
import { refreshHousehold } from "../../lib/ledgerListener";
import { compareNames, listText } from "../../lib/locale";
import type { Household } from "../../lib/types";
import { reportsPath, useCatalogue, useSavedReports } from "../../reports/queries";
import type { LoadedReport, SavedReport } from "../../reports/types";
import { definitionLine, reportName } from "../../reports/words";
import { PRESETS, REPORTS, type ReportKey, type ReportPreset } from "../Reports";
import { NameReport } from "./ReportBuilder";

export function AllReports({
  household,
  onOpen,
  onOpenReport,
  onDashboard,
}: {
  household: Household;
  /** Open one of the app's own report pages; a preset card passes its settings. */
  onOpen: (key: ReportKey, preset?: ReportPreset) => void;
  /** Open a report in the builder. */
  onOpenReport: (report: string) => void;
  onDashboard: () => void;
}) {
  useLingui();
  const client = useQueryClient();
  const saved = useSavedReports(household);
  const catalogue = useCatalogue(household);
  const toasts = useToasts();
  const [deleting, setDeleting] = useState<SavedReport | null>(null);
  const [renaming, setRenaming] = useState<SavedReport | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const changed = () => void refreshHousehold(client, household.id);
  const remove = useMutation({
    mutationFn: (one: SavedReport) => api.del(reportsPath(household, `saved/${one.id}`)),
    onSuccess: () => {
      setDeleting(null);
      changed();
      toasts.say(t`Deleted. You can undo it in History.`);
    },
  });
  const load = useMutation({
    mutationFn: async (picked: File) =>
      api.post<LoadedReport>(reportsPath(household, "saved/file"), { text: await picked.text() }),
    onSuccess: ({ report, removed_filters }) => {
      changed();
      const { name } = report;
      const filters = listText(removed_filters.map(filterWord));
      toasts.say(
        removed_filters.length > 0
          ? t({ message: `Added ${name}. Its filter on ${filters} was left out: those belong to the household it came from.`, comment: "After adding a report from a file. {filters} is one or more of: accounts, categories, payees" })
          : t({ message: `Added ${name}.`, comment: "After adding a report from a file" }),
      );
    },
  });

  const mine = [...(saved.data ?? [])].sort((a, b) => compareNames(a.name, b.name));

  return (
    <>
      <div className="dash-head">
        <div className="screen-title">
          <h1><Trans comment="Menu item and the name of its screen: the list of every report">All reports</Trans></h1>
          <HelpMark />
        </div>
        <div className="dash-actions">
          <button type="button" className="link" onClick={onDashboard}>
            <Trans comment="Menu item and the name of its screen: the household's reports as tiles">Dashboard</Trans>
          </button>
          <button type="button" disabled={load.isPending} onClick={() => file.current?.click()}>
            <Trans comment="Button on the All reports screen: adds a report somebody saved as a file">Add from a file…</Trans>
          </button>
          <input
            ref={file}
            type="file"
            accept=".json,application/json"
            hidden
            aria-label={t`A report saved as a file`}
            onChange={(event) => {
              const picked = event.target.files?.[0];
              event.target.value = "";
              if (picked) load.mutate(picked);
            }}
          />
        </div>
      </div>

      <Problem error={saved.error ?? catalogue.error ?? load.error} />

      <h2><Trans comment="Heading on the All reports screen: the reports this household made">Your saved reports</Trans></h2>
      {saved.data && mine.length === 0 ? (
        <p className="muted small">
          <Trans>None yet. Open a report below, change it, and save it under a name.</Trans>
        </p>
      ) : (
        <ul className="report-index report-index-two">
          {mine.map((one) => (
            <li key={one.id}>
              <Card name={one.name} blurb={definitionLine(one.definition)} onOpen={() => onOpenReport(`saved:${one.id}`)} />
              <span className="report-card-actions">
                <button type="button" className="link" aria-label={t({ message: `Rename ${one.name}`, comment: "Screen-reader name of a button on the All reports screen" })} onClick={() => setRenaming(one)}>
                  <Trans comment="Button on a saved report: verb">Rename</Trans>
                </button>
                <button type="button" className="link" aria-label={t({ message: `Delete ${one.name}`, comment: "Screen-reader name of a button on the All reports screen" })} onClick={() => { remove.reset(); setDeleting(one); }}>
                  <Trans comment="Button on a saved report: verb">Delete</Trans>
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <h2><Trans comment="Heading on the All reports screen: the reports the app comes with">Built in</Trans></h2>
      <ul className="report-index report-index-two">
        {REPORTS.map((one) => (
          <li key={one.key}><Card name={one.label} blurb={one.blurb} onOpen={() => onOpen(one.key)} /></li>
        ))}
        {PRESETS.map((one) => (
          <li key={one.key}><Card name={one.label} blurb={one.blurb} onOpen={() => onOpen(one.report, one.settings())} /></li>
        ))}
        {(catalogue.data?.built_in ?? []).map((one) => (
          <li key={one.key}>
            <Card
              name={reportName(`builtin:${one.key}`, null)}
              blurb={definitionLine(one.definition)}
              onOpen={() => onOpenReport(`builtin:${one.key}`)}
            />
          </li>
        ))}
      </ul>

      {deleting && (
        <Dialog title={t({ message: `Delete ${deleting.name}?`, comment: "Title of a question on the All reports screen" })} onClose={() => setDeleting(null)}>
          <Problem error={remove.error} />
          <p><Trans>It leaves the dashboard too. You can undo this in History.</Trans></p>
          <div className="dialog-actions">
            <button type="button" className="primary" disabled={remove.isPending} onClick={() => remove.mutate(deleting)}>
              <Trans comment="Button that confirms deleting a saved report: verb">Delete the report</Trans>
            </button>
            <button type="button" onClick={() => setDeleting(null)}>
              <Trans comment="Button that closes a question without saving: verb">Cancel</Trans>
            </button>
          </div>
        </Dialog>
      )}
      {renaming && (
        <NameReport
          title={t({ message: `Rename ${renaming.name}`, comment: "Screen-reader name of a button on the All reports screen" })}
          start={renaming.name}
          save={(name) =>
            api.put<SavedReport>(reportsPath(household, `saved/${renaming.id}`), { revision: renaming.revision, name })
          }
          onSaved={() => {
            setRenaming(null);
            changed();
          }}
          onClose={() => setRenaming(null)}
        />
      )}
      <Toasts items={toasts.items} onDone={toasts.dismiss} />
    </>
  );
}

function filterWord(name: string): string {
  switch (name) {
    case "accounts":
      return t({ message: "accounts", comment: "A filter left out of a report added from a file, lower case. See GLOSSARY.md" });
    case "payees":
      return t({ message: "payees", comment: "A filter left out of a report added from a file, lower case. See GLOSSARY.md" });
    default:
      return t({ message: "categories", comment: "A filter left out of a report added from a file, lower case. See GLOSSARY.md" });
  }
}

function Card({ name, blurb, onOpen }: { name: string; blurb: ReactNode; onOpen: () => void }) {
  return (
    <button type="button" className="report-card" onClick={onOpen}>
      <span className="report-card-name">{name}</span>
      <span className="muted small">{blurb}</span>
    </button>
  );
}
