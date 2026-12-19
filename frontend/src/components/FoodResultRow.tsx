import type { Food } from '../api/foods';
import { ScoreBadge } from './ScoreBadge';
import './FoodSearch.css';

const amount = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });

export function FoodResultRow({ food, favorite, pending, onFavorite, onSelect, onScore }: {
  food: Food;
  favorite: boolean;
  pending: boolean;
  onFavorite: () => void;
  onSelect?: () => void;
  onScore?: () => void;
}) {
  const n = food.nutrition;
  const details = <>
    <strong>{food.name}</strong>
    <small>
      <span>{amount.format(n.caloriesKcal)} kcal</span>{' · '}
      <span>P {amount.format(n.proteinG)} g</span>{' · '}
      <span>F {amount.format(n.fatG)} g</span>{' · '}
      <span>C {amount.format(n.carbsG)} g</span>{' '}<span>/ 100 g</span>
    </small>
  </>;

  return <li className="food-result-row">
    {onSelect ? <button type="button" className="food-result-main" onClick={onSelect}
      aria-label={`${food.name}: ${n.caloriesKcal} kcal, ${n.proteinG} g protein, ${n.carbsG} g carbs, ${n.fatG} g fat per 100 g`}>
      {details}
    </button> : <div className="food-result-main">{details}</div>}
    <div className="food-result-actions">
      {food.longevityScore != null && <ScoreBadge score={food.longevityScore} onClick={onScore} />}
      <button type="button" className="food-favorite" aria-label={`Favorite ${food.name}`}
        title={favorite ? 'Remove from Favorites' : 'Save to Favorites'}
        aria-pressed={favorite} disabled={pending} onClick={onFavorite}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill={favorite ? 'currentColor' : 'none'}
          stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" />
        </svg>
      </button>
    </div>
  </li>;
}
