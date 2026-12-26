/**
 * One small line with no axis: the shape of a year, not its figures (#71).
 *
 * Each has a scale of its own, from zero to its own highest, so it is for
 * seeing which one moved and never for comparing two. The caller writes the
 * latest and the highest figure beside it.
 */

import { linePath } from "./TimePlot";

const W = 120;
const H = 34;

export function Sparkline({ values }: { values: number[] }) {
  const high = Math.max(...values, 1);
  const low = Math.min(...values, 0);
  const x = (at: number) => (values.length > 1 ? (at * W) / (values.length - 1) : W / 2);
  const y = (value: number) => H - 2 - ((value - low) / (high - low)) * (H - 4);
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={linePath(values, x, y)} className="plot-line plot-l1" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
