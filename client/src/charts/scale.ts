/**
 * The arithmetic every chart here shares (#69).
 *
 * The charts are drawn by hand in SVG, with no charting library: the app
 * already ships none, the shapes are few, and every figure in them has to be a
 * focusable thing with the rows behind it.
 */

/** Round steps for the value axis: 1, 2 or 5 times a power of ten. */
export function ticks(low: number, high: number, wanted = 4): number[] {
  if (high === low) return [low];
  const raw = (high - low) / wanted;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((one) => one * power).find((one) => one >= raw) ?? raw;
  const first = Math.floor(low / step) * step;
  const answer: number[] = [];
  for (let at = first; at <= high + step / 2; at += step) answer.push(Math.round(at));
  return answer;
}

/** How many series wear a colour of their own; the rest share the neutral one. */
export const COLOURS = 7;
/** The neutral colour's slot, for "other". */
export const OTHER = COLOURS + 1;

/**
 * Which colour each series wears, across every panel of one report.
 *
 * The same thing wears the same colour in the EUR panel and the GBP one, as
 * long as there are colours enough for all of them; with more, each panel
 * gives its own largest series the colours.
 */
export function slotsFor(panels: string[][]): Map<string, number>[] {
  const every = [...new Set(panels.flat())];
  if (every.length <= COLOURS) {
    const shared = new Map(every.map((key, at) => [key, at + 1]));
    return panels.map(() => shared);
  }
  return panels.map((keys) => new Map(keys.slice(0, COLOURS).map((key, at) => [key, at + 1])));
}

/** Column by column, treating "nothing to state" as nothing to add. */
export function addValues(lines: (number | null)[][]): (number | null)[] {
  const first = lines[0] ?? [];
  return first.map((_, at) => {
    const known = lines.map((line) => line[at]).filter((one): one is number => one !== null);
    return known.length ? known.reduce((a, b) => a + b, 0) : null;
  });
}

/** Where the top and bottom of the value axis sit, and the lines between. */
export function axisFor(low: number, high: number): { marks: number[]; top: number; bottom: number } {
  const marks = ticks(low, high);
  return {
    marks,
    top: Math.max(high, marks[marks.length - 1] ?? high),
    bottom: Math.min(low, marks[0] ?? low),
  };
}
