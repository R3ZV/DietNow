import { useRef, useState } from 'react';
import { errorMessage } from '../api/client';
import { setFoodFavorite } from '../api/favorites';
import type { Food } from '../api/foods';

/** Keep successful heart changes when an overlapping search response arrives. */
export function useFoodFavorites() {
  const [changes, setChanges] = useState<Record<number, boolean>>({});
  const [pending, setPending] = useState<number[]>([]);
  const inFlight = useRef(new Set<number>());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const isFavorite = (food: Food) => changes[food.id] ?? food.favorite ?? false;

  async function toggle(food: Food) {
    if (inFlight.current.has(food.id)) return;
    const favorite = !isFavorite(food);
    inFlight.current.add(food.id);
    setPending((ids) => [...ids, food.id]);
    setError(null);
    setNotice('');
    try {
      await setFoodFavorite(food.id, favorite);
      setChanges((previous) => ({ ...previous, [food.id]: favorite }));
      setNotice(`${food.name} ${favorite ? 'saved to' : 'removed from'} Favorites.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      inFlight.current.delete(food.id);
      setPending((ids) => ids.filter((id) => id !== food.id));
    }
  }

  return { isFavorite, toggle, pending, error, notice };
}
