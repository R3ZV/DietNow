import { useState } from 'react';
import { errorMessage } from '../api/client';
import { logRecipe, setRecipeSaved, type Recipe } from '../api/coach';
import './RecipeCard.css';

interface RecipeCardProps {
  /** The Coach answer that holds the recipe. */
  id: number;
  recipe: Recipe;
  saved: boolean;
}

/**
 * A recipe from the Coach (US-16, mock section 6): its totals at a glance, the
 * ingredients and steps one tap away, and "Add to today" and "Save". Shown in
 * the chat and in Favorites. A fridge recipe (US-17) also names the user's foods
 * it uses and marks the pantry staples it adds.
 */
export function RecipeCard({ id, recipe, saved: savedAtFirst }: RecipeCardProps) {
  const [added, setAdded] = useState<'no' | 'adding' | 'yes'>('no');
  const [saved, setSaved] = useState(savedAtFirst);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { total, steps } = recipe;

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
      <b>{recipe.name}</b>
      <small>
        {Math.round(total.caloriesKcal)} kcal · P {Math.round(total.proteinG)} g · F {Math.round(total.fatG)} g ·
        C {Math.round(total.carbsG)} g · {steps.length} {steps.length === 1 ? 'step' : 'steps'}, {recipe.minutes} min
      </small>
      {recipe.onHand?.length ? <p className="recipe-onhand">Uses what you have: {recipe.onHand.join(', ')}</p> : null}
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
