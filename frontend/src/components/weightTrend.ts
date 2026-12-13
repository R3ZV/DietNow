/** Pure goal-progress calculations for the weight chart (US-13). Dates are YYYY-MM-DD. */
import type { WeighIn } from '../api/tracker';

const DAY = 86_400_000;
const offset = (date: string, days: number) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;

/**
 * Share of the way from `baseline` to `target` reached at `current`, 0-100 (US-13).
 * Moving away from the target counts as 0; overshooting it counts as 100.
 */
export function progressToTarget(baseline: number, target: number, current: number) {
  if (target === baseline) return 100;
  return Math.round(Math.min(1, Math.max(0, (current - baseline) / (target - baseline))) * 100);
}

/** Change between the first and last weigh-in of the 4 weeks ending at `day`, and its weekly rate. */
export function fourWeekTrend(entries: WeighIn[], day: string) {
  const recent = entries.filter(e => e.loggedOn <= day && e.loggedOn >= offset(day, -28));
  const first = recent[0], last = recent.at(-1);
  if (!first || !last || first === last) return undefined;
  const change = last.weightKg - first.weightKg;
  return { change, perWeek: change / daysBetween(first.loggedOn, last.loggedOn) * 7 };
}
