import { useState } from 'react';
import { errorMessage } from '../api/client';
import { logRecipe, setRecipeSaved, type GapClosure, type Recipe } from '../api/coach';
import { formatAmount } from '../api/healthspan';
import type { NutritionTotals } from '../api/tracker';
import { MealScoreBadge } from './LongevityInsight';
import './RecipeCard.css';

interface RecipeCardProps {
  /** The Coach answer that holds the recipe. */
  id: number;
  recipe: Recipe;
  saved: boolean;
}

/** Verdicts shown in full; the other gaps a recipe helps are named in one line. */
const MAX_VERDICTS = 3;

const macros = (n: NutritionTotals) =>
  `${Math.round(n.caloriesKcal)} kcal · P ${Math.round(n.proteinG)} g · F ${Math.round(n.fatG)} g · C ${Math.round(n.carbsG)} g`;

/** How a recipe closes the day's gaps, as the mock's green verdict cards. */
function Verdicts({ closes }: { closes: GapClosure[] }) {
  const others = closes.slice(MAX_VERDICTS);
  return (
    <>
      <ul className="verdicts" aria-label="How it closes your gaps">
        {closes.slice(0, MAX_VERDICTS).map((gap) => (
          <li key={gap.key} className="verdict">
            <span aria-hidden="true">🌿</span>
            <b>{gap.label}</b>
            <span className="pts">+{formatAmount(gap.amount, gap.unit)} {gap.unit}</span>
            <small>
              {' '}from {gap.foods.join(' and ')}: {gap.beforePercent}% → {gap.afterPercent}% of your daily target
            </small>
          </li>
        ))}
      </ul>
      {others.length > 0 && <div className="recipe-note">Also helps with {others.map((gap) => gap.label).join(', ')}.</div>}
    </>
  );
}

/**
 * A recipe from the Coach (US-16, mock section 6): its totals at a glance, the
 * ingredients and steps one tap away, and "Add to today" and "Save". Shown in
 * the chat and in Favorites. A fridge recipe (US-17) also names the user's foods
 * it uses and marks the pantry staples it adds. The longevity score, its reasons,
 * the budget and the gaps it closes come from the server (US-22).
 */
export function RecipeCard({ id, recipe, saved: savedAtFirst }: RecipeCardProps) {
  const [added, setAdded] = useState<'no' | 'adding' | 'yes'>('no');
  const [saved, setSaved] = useState(savedAtFirst);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { total, steps, budget } = recipe;

  async function add() {
    setAdded('adding');
    setError(null);
    try {
      await logRecipe(id);
      setAdded('yes');
    } catch (err) {
      setAdded('no');
      setError(errorMessage(err));
    }
  }

  async function toggleSave() {
    setSaving(true);
    setError(null);
    try {
      await setRecipeSaved(id, !saved);
      setSaved(!saved);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="recipe-card" aria-label={recipe.name}>
      <div className="recipe-head">
        <b>{recipe.name}</b>
        {recipe.longevityScore != null && <MealScoreBadge name={recipe.name} score={recipe.longevityScore} items={recipe.ingredients} />}
      </div>
      <small>
        {macros(total)} · {steps.length} {steps.length === 1 ? 'step' : 'steps'}, {recipe.minutes} min
      </small>
      {recipe.onHand?.length ? <p className="recipe-onhand">Uses what you have: {recipe.onHand.join(', ')}</p> : null}
      {recipe.tags?.length ? (
        <div className="recipe-tags">
          {recipe.tags.map(({ label, kind }) => <span key={label} className={kind === 'negative' ? 'tag bad' : 'tag'}>{label}</span>)}
        </div>
      ) : null}
      {recipe.closes?.length ? <Verdicts closes={recipe.closes} /> : null}
      {budget && (budget.over.length === 0
        ? <div className="recipe-note">Fits what you have left: {macros(budget.remaining)}</div>
        : <div className="recipe-note">Today's {budget.over.join(' and ')} target was already used up.</div>)}
      <details>
        <summary>Ingredients and steps</summary>
        <ul>
          {recipe.ingredients.map((item, i) => <li key={i}>{item.name}, {item.grams} g{item.pantry && ' · pantry staple'}</li>)}
        </ul>
        <ol>
          {steps.map((step, i) => <li key={i}>{step}</li>)}
        </ol>
      </details>
      <div className="recipe-actions">
        <button type="button" className="recipe-add" disabled={added !== 'no'} onClick={() => void add()}>
          {added === 'yes' ? `Added to ${recipe.mealType}` : 'Add to today'}
        </button>
        {/* The name stays "Save"; aria-pressed and the filled heart say it is saved. */}
        <button type="button" aria-pressed={saved} disabled={saving} onClick={() => void toggleSave()}>
          <span aria-hidden="true">{saved ? '♥' : '♡'}</span> Save
        </button>
      </div>
      {error && <p role="alert" className="status-error">{error}</p>}
    </article>
  );
}
