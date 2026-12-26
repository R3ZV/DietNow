import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError, errorMessage } from '../api/client';
import { getDailySummary, scoredPortions, type DailySummary, type MealType } from '../api/tracker';
import { useAuth } from '../auth/context';
import { HealthSpanMetrics } from '../components/HealthSpanMetrics';
import { MealScoreBadge } from '../components/LongevityInsight';
import { MacroDials } from '../components/MacroDials';
import { WeeklyCalories } from '../components/WeeklyCalories';
import { WeightProgress } from '../components/WeightProgress';
import { WeightSheet } from '../components/WeightSheet';
import './TodayPage.css';

const DAY_MS = 86_400_000;
const offset = (date: string, days: number) => new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
const kcal = (value: number) => Math.round(value).toLocaleString('en-US');
const pastTitle = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });

const mealLabels: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snacks',
};

/**
 * The Today screen (mock section 3): the WHOOP-style daily dashboard the Stats tab
 * lands on. One scroll with the calories hero, macro dials, meals, the foods-added
 * and weight sections, and the weekly calories trend — every section recomputed for
 * the day picked with the ‹ / › navigation.
 */
export function TodayPage() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const planWarnings: string[] = state?.planWarnings ?? [];
  const { session } = useAuth();
  // Unset until the user navigates; the backend then shows today in the user's time zone.
  const [date, setDate] = useState<string>();
  const [summary, setSummary] = useState<DailySummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped to reload the day after a weigh-in.
  const [reloads, setReloads] = useState(0);
  const [today, setToday] = useState<string>();
  const [weightRevision, setWeightRevision] = useState(0);
  const [loggingWeight, setLoggingWeight] = useState(false);

  useEffect(() => {
    // `cancelled` drops a slow answer for a day the user has already left.
    let cancelled = false;
    getDailySummary(date)
      .then((day) => {
        if (cancelled) return;
        if (!date) setToday(day.date);
        setSummary(day);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) navigate('/login', { replace: true });
        else setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [date, reloads, navigate]);

  if (!summary) {
    return (
      <section>
        <h1>Today</h1>
        {error ? (
          <p role="alert" className="status-error">{error}</p>
        ) : (
          <p className="muted">Loading today…</p>
        )}
      </section>
    );
  }

  const { consumed, targets, remaining } = summary;
  const day = summary.date;
  const accountCreatedOn = summary.accountCreatedOn ?? session?.user?.createdAt?.slice(0, 10);
  const isToday = !today || day === today;
  const title = isToday ? 'Today' : pastTitle.format(new Date(`${day}T00:00:00Z`));
  const weightAction = isToday ? "Log today's weight" : 'Log weight';
  const foods = summary.meals.reduce((count, meal) => count + meal.entries.length, 0);
  const mealsLogged = summary.meals.filter((meal) => meal.entries.length > 0).length;

  return (
    <section>
      <header className="day-nav">
        <button
          type="button"
          aria-label="Previous day"
          disabled={!accountCreatedOn || day <= accountCreatedOn}
          onClick={() => setDate(offset(day, -1))}
        >‹</button>
        <h1>{title}</h1>
        <button type="button" aria-label="Next day" disabled={isToday} onClick={() => setDate(offset(day, 1))}>›</button>
      </header>
      {error && <p role="alert" className="status-error">{error}</p>}

      {isToday && planWarnings.map(warning => <p role="status" key={warning}>{warning}</p>)}
      <section className="cal-hero" aria-label="Calories" aria-live="polite">
        <div className="cal-big">
          {kcal(consumed.caloriesKcal)}
          {targets && <span> / {kcal(targets.caloriesKcal)}</span>}
        </div>
        <div className="cal-label">calories</div>
        {remaining && (
          remaining.caloriesKcal >= 0 ? (
            <div className="cal-sub">{kcal(remaining.caloriesKcal)} remaining</div>
          ) : (
            <div className="cal-sub over">{kcal(-remaining.caloriesKcal)} over</div>
          )
        )}
      </section>

      <MacroDials consumed={consumed} targets={targets} />

      <section aria-label="Meals">
        <div className="section-head"><h2>Meals</h2><span className="range-label">{title}</span></div>
        <div className="meals">
          {summary.meals.map((meal) => (
            <div className="meal-row" key={meal.mealType}>
              <div className="what">
                <b>{mealLabels[meal.mealType]}</b>
                <span>{meal.entries.map((entry) => entry.foodName).join(', ') || 'Nothing logged'}</span>
              </div>
              <div className="meal-side">
                {meal.longevityScore != null && <MealScoreBadge name={mealLabels[meal.mealType]} score={meal.longevityScore} items={scoredPortions(meal.entries)} />}
                <span className="kcal">{kcal(meal.subtotal.caloriesKcal)}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <HealthSpanMetrics key={`${day}-${reloads}`} day={day} />

      <section aria-label="Foods added">
        <div className="section-head"><h2>Foods added</h2><span className="range-label">{title}</span></div>
        <div className="stat-cards">
          <div className="stat"><b>{foods}</b><span>foods</span></div>
          <div className="stat"><b>{mealsLogged}</b><span>meals</span></div>
        </div>
      </section>

      <section aria-label="Weight">
        <div className="section-head"><h2>Weight</h2><span className="range-label">Last 30 days</span></div>
        <WeightProgress key={`${day}-${weightRevision}`} day={day} today={today ?? day} accountCreatedOn={accountCreatedOn ?? day} />
        <button type="button" className="weight-primary today-weight-button" onClick={() => setLoggingWeight(true)}>
          {weightAction}
        </button>
      </section>

      <section aria-label="Calories this week">
        <div className="section-head"><h2>Calories this week</h2><span className="range-label">7 days</span></div>
        <WeeklyCalories day={day} goalKcal={targets?.caloriesKcal ?? null} />
      </section>

      {loggingWeight && (
        <WeightSheet
          minDate={accountCreatedOn}
          maxDate={today}
          title={weightAction}
          day={day}
          weightKg={summary.weightKg}
          onCancel={() => setLoggingWeight(false)}
          onSaved={(saved) => {
            setLoggingWeight(false);
            setWeightRevision((n) => n + 1);
            // Pin the saved day, so the reload cannot jump to a new "today" after midnight.
            setDate(saved);
            setReloads((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}
