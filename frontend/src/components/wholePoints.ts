/**
 * Rounds a meal's fractional contributions to whole points that still add up to
 * its score: everything is rounded down, then the largest remainders get the
 * spare points.
 */
export function wholePoints(contributions: number[], score: number): number[] {
  const points = contributions.map(Math.floor);
  const spare = score - points.reduce((sum, p) => sum + p, 0);
  contributions
    .map((value, i) => ({ i, rest: value - points[i] }))
    .sort((a, b) => b.rest - a.rest)
    .slice(0, Math.max(0, spare))
    .forEach(({ i }) => { points[i] += 1; });
  return points;
}
