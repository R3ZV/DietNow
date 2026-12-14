import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, errorMessage } from '../api/client';
import { getSavedRecipes, type ChatMessage } from '../api/coach';
import { RecipeCard } from '../components/RecipeCard';

/** The Favorites tab (US-16, mock section 7): the recipes saved from the Coach, newest first. */
export function FavoritesPage() {
  const navigate = useNavigate();
  const [saved, setSaved] = useState<ChatMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <section>
      <h1>Favorites</h1>
      <p className="muted">Recipes you saved from the Coach.</p>
      {error && <p role="alert" className="status-error">{error}</p>}
      {saved?.length === 0 && <p className="muted">Nothing saved yet. Tap Save on a recipe card in the Coach.</p>}
      {saved?.map((m) => m.recipe && <RecipeCard key={m.id} id={m.id} recipe={m.recipe} saved />)}
    </section>
  );
}
