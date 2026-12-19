import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, errorMessage } from '../api/client';
import { getSavedRecipes, type ChatMessage } from '../api/coach';
import { RecipeCard } from '../components/RecipeCard';
import { getFavoriteFoods } from '../api/favorites';
import type { Food } from '../api/foods';
import { FoodResultRow } from '../components/FoodResultRow';
import { ScoreInsightModal } from '../components/ScoreInsightModal';
import { useFoodFavorites } from '../components/useFoodFavorites';

/** Saved search foods and Coach recipes (mock section 7). */
export function FavoritesPage() {
  const navigate = useNavigate();
  const [saved, setSaved] = useState<ChatMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [foods, setFoods] = useState<Food[] | null>(null);
  const [foodError, setFoodError] = useState<string | null>(null);
  const [insightFoodId, setInsightFoodId] = useState(0); // 0 = closed
  const favorites = useFoodFavorites();

  useEffect(() => {
    let cancelled = false;
    getSavedRecipes()
      .then(({ messages }) => {
        if (!cancelled) setSaved(messages);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) navigate('/login', { replace: true });
        else setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  useEffect(() => {
    let cancelled = false;
    getFavoriteFoods().then(({ foods }) => {
      if (!cancelled) setFoods(foods);
    }).catch((err: unknown) => {
      if (cancelled) return;
      if (err instanceof ApiError && err.status === 401) navigate('/login', { replace: true });
      else setFoodError(errorMessage(err));
    });
    return () => { cancelled = true; };
  }, [navigate]);

  const visibleFoods = foods?.filter(favorites.isFavorite);

  return (
    <section>
      <h1>Favorites</h1>
      <p className="muted">Your saved foods and Coach recipes, all in one place.</p>
      <section className="favorite-foods" aria-label="Saved foods">
        <h2>Foods</h2>
        {(foodError || favorites.error) && <p role="alert" className="status-error">{foodError || favorites.error}</p>}
        <p role="status" className="food-sr-only">{favorites.notice}</p>
        {!foods && !foodError && <p className="muted">Loading saved foods…</p>}
        {visibleFoods?.length === 0 && <p className="muted">Tap the heart beside a search result to save a food here.</p>}
        <ul className="food-results">
          {visibleFoods?.map((food) => <FoodResultRow key={food.id} food={food} favorite
            pending={favorites.pending.includes(food.id)} onFavorite={() => void favorites.toggle(food)}
            onScore={() => setInsightFoodId(food.id)} />)}
        </ul>
      </section>
      <section className="favorite-recipes" aria-label="Saved recipes">
        <h2>Recipes</h2>
        {error && <p role="alert" className="status-error">{error}</p>}
        {saved?.length === 0 && <p className="muted">Nothing saved yet. Tap Save on a recipe card in the Coach.</p>}
        {saved?.map((m) => m.recipe && <RecipeCard key={m.id} id={m.id} recipe={m.recipe} saved />)}
      </section>
      {insightFoodId > 0 && <ScoreInsightModal key={insightFoodId} foodId={insightFoodId} onClose={() => setInsightFoodId(0)} />}
    </section>
  );
}
