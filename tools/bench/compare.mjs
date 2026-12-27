/** A new field in the cache adds a little to every size. More than this needs a reason. */
const TOLERANCE = 0.05;
/** Sorts the measured rows into those worse and better than the baseline. All of them are costs. */
export function compare(rows, baseline) {
  const worse = [];
  const better = [];
  const key = ([scenario, metric]) => `${scenario}: ${metric}`;
  for (const row of rows) {
    const value = row[2];
    const known = baseline[key(row)];
    if (known === undefined) worse.push(`${key(row)} is not in the baseline`);
    else if (value > known * (1 + TOLERANCE)) worse.push(`${key(row)}: ${known} -> ${value}`);
    else if (value < known * (1 - TOLERANCE)) better.push(`${key(row)}: ${known} -> ${value}`);
  }
  const measured = new Set(rows.map(key));
  for (const name of Object.keys(baseline))
    if (!measured.has(name)) worse.push(`${name} is no longer measured`);
  return { worse, better };
}
export const toBaseline = (rows) =>
  Object.fromEntries(rows.map(([scenario, metric, value]) => [`${scenario}: ${metric}`, value]));
