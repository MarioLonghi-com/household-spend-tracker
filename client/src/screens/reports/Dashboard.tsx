/**
 * The dashboard: the household's reports as tiles, in an order of its own
 * (#511). The Reports section opens here.
 *
 * A tile names a report -- a built-in or a saved one -- and a width, so a
 * report changed in the builder is changed on its tile. All of them are asked
 * for in one request.
 *
 * **Arranging is a mode with buttons.** Up, down, a place and a width do
 * everything, by keyboard and on a phone; dragging a tile by its handle is an
 * extra. Nothing is stored until Save, which is one act in History.
 */

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLingui } from "@lingui/react";
import { Empty, Problem, Toasts, useToasts } from "../../components/bits";
import { HelpMark } from "../../help/HelpMark";
import { api } from "../../lib/api";
import { refreshHousehold } from "../../lib/ledgerListener";
import type { Household } from "../../lib/types";
import { ReportView } from "../../reports/ReportView";
import { reportsPath, useCatalogue, useDashboard, useRun, useSavedReports } from "../../reports/queries";
import type { DashboardTiles, ReportResult, Tile } from "../../reports/types";
import { datesText, reportName } from "../../reports/words";
import type { RegisterPreset } from "../Register";

/** A new tile's width, out of four. */
const NEW_SPAN = 2;

/** The tiles with the one at `from` moved to `to`. */
export function moved(tiles: Tile[], from: number, to: number): Tile[] {
  if (to < 0 || to >= tiles.length || from === to) return tiles;
  const next = [...tiles];
  const [one] = next.splice(from, 1);
  next.splice(to, 0, one);
  return next;
}

export function Dashboard({
  household,
  onOpenReport,
  onAllReports,
  onOpenRegister,
}: {
  household: Household;
  /** Opens a report in the builder: `builtin:<key>` or `saved:<id>`. */
  onOpenReport: (report: string) => void;
  onAllReports: () => void;
  onOpenRegister: (preset: RegisterPreset) => void;
}) {
  useLingui();
  const client = useQueryClient();
  const dashboard = useDashboard(household);
  const saved = useSavedReports(household);
  const catalogue = useCatalogue(household);
  //: The arrangement being edited, and the revision it started from.
  const [draft, setDraft] = useState<DashboardTiles | null>(null);
  const [dragged, setDragged] = useState<number | null>(null);
  const toasts = useToasts();

  const tiles = draft?.tiles ?? dashboard.data?.tiles ?? [];
  const run = useRun(household, tiles.map((one) => ({ report: one.report })));
  const results = new Map((run.data ?? []).map((one) => [one.report, one]));

  const names = new Map((saved.data ?? []).map((one) => [`saved:${one.id}`, one.name]));
  const nameOf = (report: string) => reportName(report, results.get(report)?.name ?? names.get(report));

  const kept = (answer: DashboardTiles) => {
    client.setQueryData(["report-dashboard", household.id], answer);
    setDraft(null);
    void refreshHousehold(client, household.id);
  };
  const save = useMutation({
    mutationFn: (one: DashboardTiles) => api.put<DashboardTiles>(reportsPath(household, "dashboard"), one),
    onSuccess: (answer) => {
      kept(answer);
      toasts.say(t`The dashboard is saved.`);
    },
  });
  const reset = useMutation({
    mutationFn: () => api.del<DashboardTiles>(reportsPath(household, "dashboard")),
    onSuccess: (answer) => {
      kept(answer);
      toasts.say(t`The dashboard is back to how it came. The old one is in History.`);
    },
  });
  const busy = save.isPending || reset.isPending;
  const edit = (next: Tile[]) => draft && setDraft({ ...draft, tiles: next });

  const shown = new Set(tiles.map((one) => one.report));
  const offered = [
    ...(catalogue.data?.built_in ?? []).map((one) => `builtin:${one.key}`),
    ...(saved.data ?? []).map((one) => `saved:${one.id}`),
  ].filter((one) => !shown.has(one));
  const full = tiles.length >= (catalogue.data?.limits.tiles ?? 24);

  return (
    <>
      <div className="dash-head">
        <div className="screen-title">
          <h1><Trans comment="Screen title: the household's reports as tiles">Dashboard</Trans></h1>
          <HelpMark />
        </div>
        <div className="dash-actions">
          {draft ? (
            <>
              <button type="button" className="primary" disabled={busy} onClick={() => save.mutate(draft)}>
                <Trans comment="Button on the Dashboard while arranging tiles: verb">Save</Trans>
              </button>
              <button type="button" disabled={busy} onClick={() => { setDraft(null); save.reset(); reset.reset(); }}>
                <Trans comment="Button on the Dashboard while arranging tiles: verb">Cancel</Trans>
              </button>
              {draft.revision > 0 && (
                <button type="button" disabled={busy} onClick={() => reset.mutate()}>
                  <Trans comment="Button on the Dashboard while arranging tiles: puts back the tiles the app comes with">Reset to default</Trans>
                </button>
              )}
            </>
          ) : (
            <>
              <button type="button" className="link" onClick={onAllReports}>
                <Trans comment="Menu item and the name of its screen: the list of every report">All reports</Trans>
              </button>
              <button type="button" disabled={!dashboard.data} onClick={() => dashboard.data && setDraft(dashboard.data)}>
                <Trans comment="Button on the Dashboard: change the tiles' order, widths and which there are">Arrange tiles</Trans>
              </button>
              <button type="button" className="primary" onClick={() => onOpenReport("builtin:category-mix")}>
                <Trans comment="Button on the Dashboard, and the name of the screen it opens: noun, where a report is put together">Report builder</Trans>
              </button>
            </>
          )}
        </div>
      </div>

      <Problem error={dashboard.error ?? save.error ?? reset.error ?? run.error} />

      {draft && (
        <div className="dash-add">
          <label>
            <span><Trans comment="Label of a dropdown on the Dashboard while arranging tiles">Add a tile</Trans></span>
            <select
              value=""
              disabled={full || offered.length === 0}
              onChange={(event) => edit([...tiles, { report: event.target.value, span: NEW_SPAN }])}
            >
              <option value="">{t`Choose a report…`}</option>
              {offered.map((report) => (
                <option key={report} value={report}>{nameOf(report)}</option>
              ))}
            </select>
          </label>
          <span className="muted small">
            <Trans>The buttons do everything. On a computer you can also drag a tile by its handle.</Trans>
          </span>
        </div>
      )}

      {dashboard.isLoading ? (
        <p className="muted"><Trans comment="Text on the app's menu and frame">Loading…</Trans></p>
      ) : tiles.length === 0 ? (
        <Empty>
          <Trans>There are no tiles here. Press Arrange tiles to add some.</Trans>
        </Empty>
      ) : (
        <div className="dash">
          {tiles.map((tile, at) => (
            <TileView
              key={tile.report}
              household={household}
              tile={tile}
              name={nameOf(tile.report)}
              result={results.get(tile.report)}
              arranging={
                draft && {
                  at,
                  count: tiles.length,
                  onMove: (to) => edit(moved(tiles, at, to)),
                  onSpan: (span) => edit(tiles.map((one, n) => (n === at ? { ...one, span } : one))),
                  onRemove: () => edit(tiles.filter((_, n) => n !== at)),
                  dragging: dragged === at,
                  onDrag: (going) => setDragged(going ? at : null),
                  onOver: () => {
                    if (dragged === null || dragged === at) return;
                    edit(moved(tiles, dragged, at));
                    setDragged(at);
                  },
                }
              }
              onOpen={() => onOpenReport(tile.report)}
              onOpenRegister={onOpenRegister}
            />
          ))}
        </div>
      )}
      <Toasts items={toasts.items} onDone={toasts.dismiss} />
    </>
  );
}

type Arranging = {
  at: number;
  count: number;
  onMove: (to: number) => void;
  onSpan: (span: number) => void;
  onRemove: () => void;
  dragging: boolean;
  onDrag: (going: boolean) => void;
  onOver: () => void;
};

function TileView({
  household,
  tile,
  name,
  result,
  arranging,
  onOpen,
  onOpenRegister,
}: {
  household: Household;
  tile: Tile;
  name: string;
  result: ReportResult | undefined;
  arranging: Arranging | null;
  onOpen: () => void;
  onOpenRegister: (preset: RegisterPreset) => void;
}) {
  const [asTable, setAsTable] = useState(false);
  const definition = result?.definition;
  const answer = result?.answer;
  // A figure has no table behind it, and a table is one already.
  const flips = definition && !["table", "number", "count"].includes(definition.view);
  const wide = definition && !["number", "count"].includes(definition.view);
  return (
    <section
      className={`tile tile-${tile.span}${arranging?.dragging ? " dragging" : ""}`}
      aria-label={name}
      onDragOver={
        arranging
          ? (event) => {
              event.preventDefault();
              arranging.onOver();
            }
          : undefined
      }
      onDrop={arranging ? (event) => event.preventDefault() : undefined}
    >
      {arranging && <Arrange name={name} span={tile.span} {...arranging} />}
      <header>
        <h2>{name}</h2>
        {!arranging && result && !result.error && (
          <span className="tile-links">
            {flips && (
              <button type="button" className="link" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>
                {asTable
                  ? t({ message: "Chart", comment: "Button on a report: show the chart instead of the table of its figures" })
                  : t({ message: "Table", comment: "Report builder, how a report is drawn, and the button that shows a chart's figures: noun" })}
              </button>
            )}
            <button type="button" className="link" aria-label={t({ message: `Open ${name}`, comment: "Screen-reader name of a button on a Dashboard tile: opens the report in the builder" })} onClick={onOpen}>
              <Trans comment="Button on a Dashboard tile: verb, opens the report in the builder">Open</Trans>
            </button>
          </span>
        )}
      </header>
      {result?.error ? (
        <p className="muted">
          <Trans>This report was deleted. Remove the tile, or undo the deletion in History.</Trans>
        </p>
      ) : !answer || !definition ? (
        <p className="muted"><Trans comment="Text on the app's menu and frame">Loading…</Trans></p>
      ) : (
        <>
          {wide && <p className="muted small tile-dates">{datesText(answer.since, answer.until)}</p>}
          <ReportView
            household={household}
            ask={{ report: tile.report }}
            title={name}
            definition={definition}
            answer={answer}
            asTable={asTable}
            onOpenRegister={onOpenRegister}
          />
        </>
      )}
    </section>
  );
}

function Arrange({ name, span, at, count, onMove, onSpan, onRemove, onDrag }: { name: string; span: number } & Arranging) {
  return (
    <div className="tile-arrange">
      <span
        className="tile-handle"
        draggable
        aria-hidden="true"
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", name);
          onDrag(true);
        }}
        onDragEnd={() => onDrag(false)}
      >
        ⠿
      </span>
      <button type="button" disabled={at === 0} aria-label={t({ message: `Move ${name} up`, comment: "Screen-reader name of a button on a Dashboard tile" })} onClick={() => onMove(at - 1)}>
        ↑
      </button>
      <button type="button" disabled={at === count - 1} aria-label={t({ message: `Move ${name} down`, comment: "Screen-reader name of a button on a Dashboard tile" })} onClick={() => onMove(at + 1)}>
        ↓
      </button>
      <select
        aria-label={t({ message: `Move ${name} to`, comment: "Screen-reader name of a dropdown on a Dashboard tile: which place" })}
        value={at}
        onChange={(event) => onMove(Number(event.target.value))}
      >
        {Array.from({ length: count }, (_, to) => {
          const place = to + 1;
          return (
            <option key={to} value={to}>
              {t({ message: `Place ${place}`, comment: "Option on a Dashboard tile: noun, first, second or third in the order" })}
            </option>
          );
        })}
      </select>
      <select
        aria-label={t({ message: `Width of ${name}`, comment: "Screen-reader name of a dropdown on a Dashboard tile" })}
        value={span}
        onChange={(event) => onSpan(Number(event.target.value))}
      >
        {[1, 2, 3, 4].map((wide) => (
          <option key={wide} value={wide}>
            {t({ message: `Width ${wide} of 4`, comment: "Option on a Dashboard tile: how many of the four columns it takes" })}
          </option>
        ))}
      </select>
      <button type="button" aria-label={t({ message: `Remove ${name}`, comment: "Screen-reader name of a button on a Dashboard tile: takes the tile off, keeps the report" })} onClick={onRemove}>
        <Trans comment="Button on a Dashboard tile: verb, takes the tile off and keeps the report">Remove</Trans>
      </button>
    </div>
  );
}
