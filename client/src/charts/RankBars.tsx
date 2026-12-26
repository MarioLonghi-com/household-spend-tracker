/**
 * Categories, payees or accounts, largest first, a bar for each (#69).
 *
 * Text and a bar in a row rather than an SVG, because a name can be long and
 * has to wrap; every row is a button with the rows behind it.
 */

export interface RankRow {
  key: string;
  label: string;
  value: number;
  /** The figure as it is written, currency and all. */
  text: string;
}

export function RankBars({ rows, onPick }: { rows: RankRow[]; onPick: (key: string) => void }) {
  const most = Math.max(...rows.map((one) => one.value), 1);
  return (
    <ul className="rank">
      {rows.map((one) => (
        <li key={one.key}>
          <button type="button" className="rank-row" onClick={() => onPick(one.key)}>
            <span className="rank-label">{one.label}</span>
            <span className="rank-track">
              {/* A refund can leave a category below zero: no bar, its figure says so. */}
              <span
                className="rank-bar"
                aria-hidden="true"
                style={{ width: `${(Math.max(one.value, 0) / most) * 100}%` }}
              />
            </span>
            <span className="rank-figure mono">{one.text}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
