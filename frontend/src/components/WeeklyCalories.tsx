import { useEffect, useState } from 'react';
import { getDailySummary } from '../api/tracker';
import './WeeklyCalories.css';

const DAY_MS = 86_400_000;
const offset = (date: string, days: number) => new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'narrow', timeZone: 'UTC' });
const kcal = (value: number) => Math.round(value).toLocaleString('en-US');

/** One day of the week: `kcal` is null when that day's summary could not be loaded. */
interface DayKcal {
  date: string;
  kcal: number | null;
  foods: number;
}

/**
 * The "Calories this week" section of the Today screen (mock section 3): seven daily
 * totals ending on the viewed day, a dashed line at the daily goal, and the week's
 * food stats. Each day loads on its own so one failed request cannot hide the others.
 */
export function WeeklyCalories({ day, goalKcal }: { day: string; goalKcal: number | null }) {
  const [days, setDays] = useState<DayKcal[]>();

  useEffect(() => {
    const controller = new AbortController();
    const dates = Array.from({ length: 7 }, (_, index) => offset(day, index - 6));
    Promise.allSettled(dates.map((date) => getDailySummary(date, controller.signal))).then((results) => {
      if (controller.signal.aborted) return;
      setDays(
        dates.map((date, index) => {
          const result = results[index];
          if (result.status !== 'fulfilled') return { date, kcal: null, foods: 0 };
          const summary = result.value;
          return {
            date,
            kcal: summary.consumed.caloriesKcal,
            foods: summary.meals.reduce((count, meal) => count + meal.entries.length, 0),
          };
        }),
      );
    });
    return () => controller.abort();
  }, [day]);

  if (!days) return <p className="muted">Loading this week…</p>;

  const highest = Math.max(goalKcal ?? 0, ...days.map((entry) => entry.kcal ?? 0), 1);
  // The plot area runs from y=18 (the goal ceiling) down to the axis at y=82.
  const barTop = (value: number) => 82 - (64 * value) / highest;
  const foodsThisWeek = days.reduce((count, entry) => count + entry.foods, 0);
  const daysLogged = days.filter((entry) => entry.kcal != null).length;

  return (
    <>
      <div className="week-chart">
        <svg viewBox="0 0 320 100" role="img" aria-label={`Calories per day for the 7 days ending ${day}`}>
          {days.map((entry, index) =>
            entry.kcal == null ? null : (
              <rect
                key={entry.date}
                x={34 + index * 42}
                y={barTop(entry.kcal)}
                width="26"
                height={82 - barTop(entry.kcal)}
                rx="4"
                fill="var(--accent)"
                opacity={entry.date === day ? 1 : 0.4}
              />
            ),
          )}
          {/* The goal overlay paints after the bars, so a bar that passes the goal
              cannot cover the dashed line or its label. */}
          {goalKcal != null && (
            <>
              <line x1="24" x2="316" y1={barTop(goalKcal)} y2={barTop(goalKcal)} stroke="#6b7a70" strokeWidth="1" strokeDasharray="4 3" />
              <text x="316" y={barTop(goalKcal) - 5} fontSize="8" fill="#8fa398" textAnchor="end">goal {kcal(goalKcal)}</text>
            </>
          )}
          <g fontSize="8" fill="#8fa398" textAnchor="middle">
            {days.map((entry, index) => (
              <text key={entry.date} x={47 + index * 42} y="95">
                {weekday.format(new Date(`${entry.date}T00:00:00Z`))}
              </text>
            ))}
          </g>
        </svg>
      </div>
      <div className="stat-cards">
        <div className="stat"><b>{foodsThisWeek}</b><span>foods this week</span></div>
        <div className="stat"><b>{Math.round(foodsThisWeek / 7)}</b><span>per day avg</span></div>
        <div className="stat"><b>{daysLogged}</b><span>days logged</span></div>
      </div>
    </>
  );
}
