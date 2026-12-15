import { apiFetch } from './client';
import type { Food } from './foods';

export const getFavoriteFoods = () => apiFetch<{ foods: Food[] }>('/favorites/foods');

export const setFoodFavorite = (foodId: number, favorite: boolean) =>
  apiFetch<{ foodId: number; favorite: boolean }>(`/favorites/foods/${foodId}`, {
    method: favorite ? 'PUT' : 'DELETE',
  });
