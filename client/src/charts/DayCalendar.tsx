/**
 * A square for each day, darker for more: a row per month, 31 columns (#71).
 *
 * Only a day with something on it is a button. The whole calendar is one stop
 * for the Tab key, like every chart here: the arrows move between those days,
 * up and down by about a month.
 */

import { Fragment, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { monthShort } from "../lib/locale";

export interface CalendarDay {
  /** ISO. */
  day: string;
  value: number;
  /** The date and its figure, for the tooltip and a screen reader. */
  spoken: string;
}

const DAYS = Array.from({ length: 31 }, (_, at) => at + 1);

/**
 * Three amounts that sort this many days into four shades, rounded to figures
 * a person can hold: 1, 2 or 5 times a power of ten. Fewer when the days are
 * too alike to need three.
 */
export function shadesFor(values: number[], factor = 100): number[] {
  const known = values.filter((one) => one > 0).sort((a, b) => a - b);
  if (known.length === 0) return [];
  const cuts = [0.4, 0.75, 0.95].map((part) => {
    const at = known[Math.min(Math.floor(known.length * part), known.length - 1)] / factor;
    const power = 10 ** Math.floor(Math.log10(Math.max(at, 1)));
    const step = [5, 2, 1].map((one) => one * power).find((one) => one <= Math.max(at, 1)) ?? power;
    return Math.round(step * factor);
  });
  return [...new Set(cuts)];
}

export function shadeOf(value: number, cuts: number[]): number {
  if (value <= 0) return 0;
  return 1 + cuts.filter((cut) => value > cut).length;
}

function daysIn(month: string): number {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index, 0)).getUTCDate();
}

export function DayCalendar({
  name,
  months,
  days,
  cuts,
  onPick,
}: {
  name: string;
  /** Every `YYYY-MM` to draw, oldest first. */
  months: string[];
  days: CalendarDay[];
  cuts: number[];
  onPick: (day: string) => void;
}) {
  const known = new Map(days.map((one, at) => [one.day, { ...one, at }]));
  const [stop, setStop] = useState(days.length - 1);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const tabStop = Math.min(Math.max(stop, 0), days.length - 1);

  const move = (event: KeyboardEvent, at: number) => {
    const apart = (other: number) =>
      Math.abs(Date.parse(days[other].day) - Date.parse(days[at].day)) / 86_400_000;
    const month = (step: -1 | 1) => {
      let to = at + step;
      while (days[to + step] && apart(to) < 28) to += step;
      return to;
    };
    const to = {
      ArrowLeft: at - 1,
      ArrowRight: at + 1,
      ArrowUp: month(-1),
      ArrowDown: month(1),
      Home: 0,
      End: days.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = Math.min(Math.max(to, 0), days.length - 1);
    setStop(next);
    buttons.current.get(days[next].day)?.focus();
  };

  return (
    <div className="calendar-scroll">
      <div className="calendar" role="group" aria-label={name}>
        <span />
        {DAYS.map((day) => (
          <span key={day} className="calendar-day" aria-hidden="true">
            {day === 1 || day % 5 === 0 ? day : ""}
          </span>
        ))}
        {months.map((month) => (
          <Fragment key={month}>
            <span className="calendar-month">
              {monthShort(month)}
              {month.endsWith("-01") ? ` ${month.slice(0, 4)}` : ""}
            </span>
            {DAYS.map((day) => {
              if (day > daysIn(month)) return <span key={day} />;
              const iso = `${month}-${String(day).padStart(2, "0")}`;
              const one = known.get(iso);
              if (!one) return <span key={day} className="calendar-cell" />;
              return (
                <button
                  key={day}
                  type="button"
                  ref={(node) => {
                    if (node) buttons.current.set(iso, node);
                    else buttons.current.delete(iso);
                  }}
                  className={`calendar-cell shade-${shadeOf(one.value, cuts)}`}
                  aria-label={one.spoken}
                  title={one.spoken}
                  tabIndex={one.at === tabStop ? 0 : -1}
                  onFocus={() => setStop(one.at)}
                  onKeyDown={(event) => move(event, one.at)}
                  onClick={() => onPick(iso)}
                />
              );
            })}
          </Fragment>
        ))}
      </div>
    </div>
  );
}
