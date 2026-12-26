import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, errorMessage } from '../api/client';
import type { Food } from '../api/foods';
import {
  addMealEntry,
  deleteMealEntry,
  getDailySummary,
  scoredPortions,
  type DailySummary,
  type MealType,
  type NewMealEntry,
} from '../api/tracker';
import { DailyDashboard } from '../components/DailyDashboard';
import { FoodSearch } from '../components/FoodSearch';
import { FoodScoreBadge, MealScoreBadge } from '../components/LongevityInsight';
import { PortionForm } from '../components/PortionForm';
import { useAuth } from '../auth/context';
import { WeightProgress } from '../components/WeightProgress';
import { WeightSheet } from '../components/WeightSheet';

const mealLabels: Record<MealType, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snacks',
};

/**
 * The daily tracker: one day's four meals, each with its foods and calorie subtotal (US-08).
 * Add Food opens a food search under that meal (US-09); picking a food asks for the grams
 * and logs the portion (US-10).
 */
export function TrackerPage({ addOnly = false }: { addOnly?: boolean }) {
  const navigate = useNavigate();
  const { session } = useAuth();
  // Unset until the user picks a day; the backend then shows today in the user's time zone.
  const [date, setDate] = useState<string>();
  const [summary, setSummary] = useState<DailySummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped to reload the day after a change.
  const [reloads, setReloads] = useState(0);
  // The meal whose Add Food panel is open (one at a time), and the food picked in it.
  const [addingTo, setAddingTo] = useState<MealType | null>(addOnly ? 'breakfast' : null);
  const [picked, setPicked] = useState<Food | null>(null);

  const [today, setToday] = useState<string>();
  const accountCreatedOn = summary?.accountCreatedOn ?? session?.user?.createdAt?.slice(0, 10);
  const [weightRevision, setWeightRevision] = useState(0);
  const [loggingWeight, setLoggingWeight] = useState(false);
  const weightAction = date ? 'Log weight' : "Log today's weight";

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
        // replace: Back from the login page must not land here and redirect again.
        if (err instanceof ApiError && err.status === 401) navigate('/login', { replace: true });
        else setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [date, reloads, navigate]);

  function toggleAddFood(meal: MealType) {
    setAddingTo(addingTo === meal ? null : meal);
    setPicked(null);
  }

  async function logPortion(entry: NewMealEntry) {
    await addMealEntry(entry);
    if (addOnly) {
      navigate('/');
      return;
    }
    setAddingTo(null);
    setPicked(null);
    reloadDay(entry.date);
  }

  async function removeEntry(id: number, day: string) {
    try {
      await deleteMealEntry(id);
      reloadDay(day);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  function reloadDay(day: string) {
    // Pin the changed day, so the reload cannot jump to a new "today" after midnight.
    setDate(day);
    setReloads((n) => n + 1);
  }

  function foodPanel(meal: MealType, day: string) {
    return picked ? (
      <PortionForm food={picked} onSubmit={(grams) => logPortion({ date: day, mealType: meal, foodId: picked.id, grams })} />
    ) : <FoodSearch onSelect={setPicked} />;
  }

  if (addOnly) return <section>
    <header className="add-food-header">
      <h1>Add food</h1>
      <button type="button" className="add-food-close" aria-label="Close add food" onClick={() => navigate('/')}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>
    </header>
    {error && <p role="alert" className="status-error">{error}</p>}
    {summary && addingTo && <>
      <label className="add-food-meal">Meal <select value={addingTo} onChange={(e) => setAddingTo(e.target.value as MealType)}>
        {summary.meals.map(({ mealType }) => <option key={mealType} value={mealType}>{mealLabels[mealType]}</option>)}
      </select></label>
      {picked && <button type="button" className="add-food-back" onClick={() => setPicked(null)}>‹ Back to search</button>}
      {foodPanel(addingTo, summary.date)}
    </>}
  </section>;

  return (
    <section>
      <h1>Daily Tracker</h1>
      {error && (
        <p role="alert" className="status-error">
          {error}
        </p>
      )}
      {summary && (
        <>
          <label>
            Date{' '}
            <input type="date" min={accountCreatedOn} max={today} value={date || summary.date} onChange={(e) => {
              if (e.target.validity.valid) setDate(e.target.value);
            }} />
          </label>
          <DailyDashboard summary={summary} />
          <div className="card-grid">
            {summary.meals.map((meal) => (
              <section key={meal.mealType} aria-label={mealLabels[meal.mealType]} className="card">
                <h2>{mealLabels[meal.mealType]}</h2>
                {meal.longevityScore != null && <MealScoreBadge name={mealLabels[meal.mealType]} score={meal.longevityScore} items={scoredPortions(meal.entries)} />}
                <p>{Math.round(meal.subtotal.caloriesKcal)} kcal</p>
                <ul>
                  {meal.entries.map((entry) => (
                    <li key={entry.id}>
                      {`${entry.foodName}, ${entry.portionGrams} g, ${Math.round(entry.nutrition.caloriesKcal)} kcal`}{' '}
                      {entry.foodId != null && entry.longevityScore != null && <FoodScoreBadge foodId={entry.foodId} name={entry.foodName} score={entry.longevityScore} />}{' '}
                      <button
                        type="button"
                        aria-label={`Delete ${entry.foodName}`}
                        onClick={() => removeEntry(entry.id, summary.date)}
                      >
                        Delete
                      </button>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  aria-expanded={addingTo === meal.mealType}
                  onClick={() => toggleAddFood(meal.mealType)}
                >
                  Add Food
                </button>
                {addingTo === meal.mealType && foodPanel(meal.mealType, summary.date)}
              </section>
            ))}
          </div>
          <section aria-label="Weight" className="card weight-card">
            <h2>Weight</h2>
            <WeightProgress key={`${summary.date}-${weightRevision}`} day={summary.date} today={today ?? summary.date} accountCreatedOn={accountCreatedOn ?? summary.date} />
            <button type="button" className="weight-primary" onClick={() => setLoggingWeight(true)}>
              {weightAction}
            </button>
          </section>
          {loggingWeight && <WeightSheet minDate={accountCreatedOn} maxDate={today} title={weightAction} day={summary.date} weightKg={summary.weightKg}
            onCancel={() => setLoggingWeight(false)} onSaved={(day) => {
              setLoggingWeight(false);
              setWeightRevision(n => n + 1);
              if (day === summary.date) setReloads((n) => n + 1);
              else reloadDay(day);
            }} />}
        </>
      )}
    </section>
  );
}
