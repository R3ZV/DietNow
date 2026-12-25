import { useEffect, useRef, useState, type FormEvent } from 'react';
import { errorMessage } from '../api/client';
import type { ScannedFood } from '../api/foods';
import type { MealType } from '../api/tracker';
import type { ScanTarget } from './BarcodeScanner';
import { ScoreBadge } from './ScoreBadge';
import { useFoodFavorites } from './useFoodFavorites';

const MAX_GRAMS = 2000; // the backend's portion limit

/** "bar" -> "Bars". */
function pluralLabel(unit: string) {
  const plural = unit + (/(s|x|ch|sh)$/.test(unit) ? 'es' : 's');
  return plural[0].toUpperCase() + plural.slice(1);
}

/** The scanned product: macros, score, portion and meal, and the add and favorite buttons. */
export function ProductSheet({ food, meal: initialMeal, meals, addLabel, onAdd, onScanAgain }:
  ScanTarget & { food: ScannedFood; onScanAgain: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const favorites = useFoodFavorites();
  // Without a known serving the portion is entered in grams.
  const servingG = food.servingG ?? 0;
  const unit = food.servingUnit || 'serving';
  const step = servingG ? 1 : 10;
  const [amount, setAmount] = useState(servingG ? '1' : '100');
  const [meal, setMeal] = useState<MealType>(initialMeal);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const grams = Math.round(Number(amount) * (servingG || 1) * 10) / 10;
  const valid = grams > 0 && grams <= MAX_GRAMS;
  const saved = favorites.isFavorite(food);
  const warnings = food.tags.filter((tag) => tag.kind === 'negative').map((tag) => tag.label);
  const n = food.nutrition;
  const perServing = (per100g: number) => Math.round(per100g * (servingG || 100) / 100);

  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    return () => sheet.close();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || pending) return;
    setPending(true);
    setError(null);
    try {
      await onAdd({ mealType: meal, foodId: food.id, grams });
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  const change = (by: number) => setAmount(String(Math.max(step, (Number(amount) || 0) + by)));

  return <dialog ref={dialog} className="scan-sheet" aria-labelledby="product-title"
    onCancel={(event) => { event.preventDefault(); if (!pending) onScanAgain(); }}>
    <div className="scan-sheet-head">
      <h2 id="product-title">Product found</h2>
      <button type="button" className="scan-sheet-close" aria-label="Close" disabled={pending} onClick={onScanAgain}>✕</button>
    </div>
    <div className="product-row">
      <div>
        <strong>{food.name}</strong>
        {food.brand && <small>{food.brand}</small>}
        <small>{`per ${servingG ? `${unit} (${servingG} g)` : '100 g'} · ${perServing(n.caloriesKcal)} kcal · P ${perServing(n.proteinG)} g · C ${perServing(n.carbsG)} g · F ${perServing(n.fatG)} g`}</small>
        {warnings.length > 0 && <span className="product-warning">{`⚠ ${warnings.join(' · ')}`}</span>}
      </div>
      {food.longevityScore != null && <ScoreBadge score={food.longevityScore} />}
    </div>
    <form onSubmit={submit}>
      <div className="product-fields">
        <div className="product-field">
          <label htmlFor="product-amount">{servingG ? pluralLabel(unit) : 'Grams'}</label>
          <div className="product-stepper">
            <button type="button" aria-label="Less" disabled={!(Number(amount) > step)} onClick={() => change(-step)}>−</button>
            <input id="product-amount" type="number" inputMode="decimal" min="0" step="any" required value={amount}
              onChange={(e) => setAmount(e.target.value)} />
            <button type="button" aria-label="More" onClick={() => change(step)}>+</button>
          </div>
        </div>
        <div className="product-field">
          <label htmlFor="product-kcal">Calories</label>
          <output id="product-kcal" htmlFor="product-amount"><b>{valid ? Math.round(n.caloriesKcal * grams / 100) : '–'}</b> kcal</output>
        </div>
      </div>
      <label className="product-meal">Meal
        <select value={meal} onChange={(e) => setMeal(e.target.value as MealType)}>
          {meals.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {grams > MAX_GRAMS && <p className="status-error">A portion can be at most {MAX_GRAMS} g.</p>}
      {(error || favorites.error) && <p role="alert" className="status-error">{error || favorites.error}</p>}
      <p className="food-sr-only" role="status">{favorites.notice}</p>
      <div className="scan-actions">
        <button type="button" className="product-heart" aria-label="Save to favorites" aria-pressed={saved}
          disabled={favorites.pending.includes(food.id)} onClick={() => void favorites.toggle(food)}>{saved ? '♥' : '♡'}</button>
        <button type="button" disabled={pending} onClick={onScanAgain}>Scan again</button>
        <button type="submit" className="scan-primary" disabled={!valid || pending}>{pending ? 'Adding…' : addLabel}</button>
      </div>
    </form>
  </dialog>;
}
