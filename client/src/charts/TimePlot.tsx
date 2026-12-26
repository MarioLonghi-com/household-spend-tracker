/**
 * Figures along a row of columns, usually months: stacked bars, lines, and
 * points on top of bars, on one value axis (#69).
 *
 * **One stop for the Tab key per chart.** The arrow keys, Home and End move
 * along the columns from there: a dashboard of six charts with twelve months
 * each would otherwise be seventy-two stops on the way to the next tile.
 *
 * Text is in the ink tokens, never in a series' colour, and no fact is in the
 * colour alone: the legend names each series, the tooltip repeats its figure,
 * and every caller offers the same figures as a table.
 */

import { useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { axisFor } from "./scale";
import { useWidth } from "./useWidth";

export interface PlotColumn {
  key: string;
  /** Under the axis. */
  label: string;
  /** What a screen reader hears on this column: its name and its figures. */
  spoken: string;
  /** Marked with "*" under its label, which the caller explains. */
  marked?: boolean;
  /** Drawn as a gap: nothing is known about it, which is not a zero. */
  missing?: boolean;
}

export interface PlotSeries {
  key: string;
  /** Its colour, 1 to 8 (`styles/charts.css`); 0 is the ink. */
  slot: number;
  /** Bars stack, up from zero and down from zero. */
  shape: "bar" | "line" | "point";
  values: (number | null)[];
}

const PAD = { top: 14, right: 12, bottom: 30 };
const TIP = 220;

/** A line through the values there are, broken where there are none. */
export function linePath(values: (number | null)[], x: (at: number) => number, y: (v: number) => number): string {
  let path = "";
  let drawing = false;
  values.forEach((value, at) => {
    if (value === null) {
      drawing = false;
      return;
    }
    path += `${drawing ? "L" : "M"}${x(at).toFixed(1)},${y(value).toFixed(1)}`;
    drawing = true;
  });
  return path;
}

export function TimePlot({
  name,
  columns,
  series,
  axis,
  tip,
  onPick,
  height = 240,
  left = 76,
}: {
  /** The chart's accessible name. */
  name: string;
  columns: PlotColumn[];
  series: PlotSeries[];
  /** A value as the axis writes it. */
  axis: (value: number) => string;
  /** What to say about the column pointed at. */
  tip: (at: number) => ReactNode;
  /** Opens the rows behind a column. Absent, the columns only have a tooltip. */
  onPick?: (at: number) => void;
  height?: number;
  /** Room for the value axis. */
  left?: number;
}) {
  const { holder, width } = useWidth(640);
  const [active, setActive] = useState<number | null>(null);
  const [stop, setStop] = useState(0);
  const hits = useRef<(SVGRectElement | null)[]>([]);

  const plotW = Math.max(width - left - PAD.right, 40);
  const plotH = height - PAD.top - PAD.bottom;
  const bars = series.filter((one) => one.shape === "bar");
  const rest = series.filter((one) => one.shape !== "bar");

  let low = 0;
  let high = 0;
  columns.forEach((_, at) => {
    const values = bars.map((one) => one.values[at] ?? 0);
    const up = values.filter((v) => v > 0).reduce((a, b) => a + b, 0);
    const down = values.filter((v) => v < 0).reduce((a, b) => a + b, 0);
    const free = rest.map((one) => one.values[at] ?? 0);
    high = Math.max(high, up, ...free);
    low = Math.min(low, down, ...free);
  });
  const { marks, top, bottom } = axisFor(low, high);
  const span = top - bottom || 1;
  const y = (value: number) => PAD.top + ((top - value) / span) * plotH;
  const band = plotW / columns.length;
  const x = (at: number) => left + band * at + band / 2;
  const bar = Math.max(Math.min(36, band * 0.6), 3);
  const every = Math.max(1, Math.ceil((columns.length * 56) / plotW));
  const tabStop = Math.min(stop, columns.length - 1);

  const move = (event: KeyboardEvent, at: number) => {
    if (onPick && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      onPick(at);
      return;
    }
    const to = {
      ArrowLeft: at - 1,
      ArrowRight: at + 1,
      Home: 0,
      End: columns.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = Math.min(Math.max(to, 0), columns.length - 1);
    setStop(next);
    hits.current[next]?.focus();
  };

  return (
    <div className="plot-chart-area" ref={holder} onMouseLeave={() => setActive(null)}>
      <svg width={width} height={height} role="group" aria-label={name}>
        {marks.map((mark) => (
          <g key={mark}>
            <line
              x1={left}
              x2={left + plotW}
              y1={y(mark)}
              y2={y(mark)}
              className={mark === 0 ? "plot-axis" : "plot-grid"}
            />
            <text x={left - 6} y={y(mark)} dy="0.32em" textAnchor="end" className="plot-tick">
              {axis(mark)}
            </text>
          </g>
        ))}
        {columns.map((column, at) => {
          let up = 0;
          let down = 0;
          return (
            <g key={column.key} className={active === at ? "plot-bar on" : "plot-bar"}>
              {column.missing && (
                <rect
                  x={x(at) - bar / 2}
                  y={PAD.top}
                  width={bar}
                  height={plotH}
                  rx={2}
                  className="plot-missing"
                />
              )}
              {bars.map((one) => {
                const value = one.values[at] ?? 0;
                if (value === 0) return null;
                const from = value > 0 ? up : down;
                const to = from + value;
                if (value > 0) up = to;
                else down = to;
                const y1 = y(Math.max(from, to));
                // A 2px gap between stacked parts: each gives up a pixel at each end.
                const h = Math.max(y(Math.min(from, to)) - y1 - 2, 1);
                return (
                  <rect
                    key={one.key}
                    x={x(at) - bar / 2}
                    y={y1 + 1}
                    width={bar}
                    height={h}
                    rx={2}
                    className={`plot-s${one.slot}`}
                  />
                );
              })}
              {column.marked && (
                <text x={x(at)} y={PAD.top + plotH + 26} textAnchor="middle" className="plot-gap-mark">
                  *
                </text>
              )}
              {at % every === 0 && (
                <text x={x(at)} y={PAD.top + plotH + 16} textAnchor="middle" className="plot-tick">
                  {column.label}
                </text>
              )}
            </g>
          );
        })}
        {rest.map((one) => (
          <g key={one.key}>
            {one.shape === "line" && (
              <path d={linePath(one.values, x, y)} className={`plot-line plot-l${one.slot}`} />
            )}
            {one.values.map((value, at) =>
              value === null ? null : (
                <circle
                  key={columns[at].key}
                  cx={x(at)}
                  cy={y(value)}
                  r={one.slot === 0 ? 4 : 3}
                  className={one.slot === 0 ? "plot-net" : `plot-dot plot-s${one.slot}`}
                />
              ),
            )}
          </g>
        ))}
        {columns.map((column, at) => (
          // The hit target: the whole band, bigger than the bar.
          <rect
            key={column.key}
            ref={(node) => {
              hits.current[at] = node;
            }}
            x={left + band * at}
            y={PAD.top}
            width={band}
            height={plotH}
            className={onPick ? "plot-hit opens" : "plot-hit"}
            role={onPick ? "button" : "img"}
            tabIndex={at === tabStop ? 0 : -1}
            aria-label={column.spoken}
            onMouseEnter={() => setActive(at)}
            onFocus={() => {
              setActive(at);
              setStop(at);
            }}
            onBlur={() => setActive(null)}
            onKeyDown={(event) => move(event, at)}
            onClick={() => onPick?.(at)}
          />
        ))}
      </svg>
      {active !== null && active < columns.length && (
        <div
          className="plot-tip"
          role="status"
          style={{ left: Math.min(Math.max(x(active) - TIP / 2, 0), Math.max(width - TIP, 0)) }}
        >
          {tip(active)}
        </div>
      )}
    </div>
  );
}

/** What each colour is. Drawn whenever there is more than one of them. */
export function Legend({ items }: { items: { key: string; slot: number; label: string }[] }) {
  return (
    <ul className="plot-legend">
      {items.map((one) => (
        <li key={one.key}>
          <span className={`plot-swatch plot-s${one.slot}`} aria-hidden="true" />
          {one.label}
        </li>
      ))}
    </ul>
  );
}
