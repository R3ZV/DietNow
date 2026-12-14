/**
 * Food search filters kept for the browser tab (#62), so they survive the food
 * search being unmounted while a portion is entered or the page is left.
 */
import { DEFAULT_FOOD_FILTERS, DIET_TAGS, type FoodFilters, type FoodSort, type MaxKcal } from '../api/foods';

export const FOOD_FILTERS_KEY = 'dietnow:food-filters';

const SORTS: FoodSort[] = ['relevance', 'protein', 'calories'];
const MAX_KCALS: MaxKcal[] = [100, 200, 400];

const defaults = (): FoodFilters => ({ ...DEFAULT_FOOD_FILTERS, tags: [] });

/** The saved filters, cleaned of unknown values; the defaults if none are usable. */
export function loadFoodFilters(): FoodFilters {
  try {
    const raw = sessionStorage.getItem(FOOD_FILTERS_KEY);
    if (raw === null) return defaults();
    const stored: unknown = JSON.parse(raw);
    if (typeof stored !== 'object' || stored === null) return defaults();
    const { sort, tags, maxKcal } = stored as Record<string, unknown>;
    if (tags !== undefined && !Array.isArray(tags)) return defaults();
    return {
      sort: SORTS.includes(sort as FoodSort) ? (sort as FoodSort) : 'relevance',
      tags: DIET_TAGS.filter((tag) => (tags ?? []).includes(tag)),
      maxKcal: MAX_KCALS.includes(maxKcal as MaxKcal) ? (maxKcal as MaxKcal) : null,
    };
  } catch {
    return defaults();
  }
}

/** Saves the filters; does nothing when storage is unavailable. */
export function saveFoodFilters(filters: FoodFilters) {
  try {
    sessionStorage.setItem(FOOD_FILTERS_KEY, JSON.stringify(filters));
  } catch {
    // Private mode or a full quota: the filters then last only until unmount.
  }
}

/** How many filters differ from the defaults; each tag counts once. */
export const activeFilterCount = (filters: FoodFilters) =>
  (filters.sort !== 'relevance' ? 1 : 0) + filters.tags.length + (filters.maxKcal !== null ? 1 : 0);
