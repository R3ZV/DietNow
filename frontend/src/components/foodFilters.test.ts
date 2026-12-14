import { vi } from 'vitest';
import { DEFAULT_FOOD_FILTERS, type FoodFilters } from '../api/foods';
import { FOOD_FILTERS_KEY, activeFilterCount, loadFoodFilters, saveFoodFilters } from './foodFilters';

describe('food filter persistence (#62)', () => {
  it('returns a fresh copy of the defaults when nothing is stored', () => {
    const filters = loadFoodFilters();

    expect(filters).toEqual(DEFAULT_FOOD_FILTERS);
    expect(filters).not.toBe(DEFAULT_FOOD_FILTERS);
    expect(filters.tags).not.toBe(DEFAULT_FOOD_FILTERS.tags);
  });

  it('loads what was saved', () => {
    const filters: FoodFilters = { sort: 'protein', tags: ['vegetarian', 'low-fat'], maxKcal: 200 };

    saveFoodFilters(filters);

    expect(sessionStorage.getItem(FOOD_FILTERS_KEY)).not.toBeNull();
    expect(loadFoodFilters()).toEqual(filters);
  });

  it('falls back to the defaults for corrupt storage', () => {
    sessionStorage.setItem(FOOD_FILTERS_KEY, '{');

    expect(loadFoodFilters()).toEqual(DEFAULT_FOOD_FILTERS);
  });

  it('drops unknown values, duplicates and odd orders', () => {
    sessionStorage.setItem(FOOD_FILTERS_KEY, JSON.stringify({
      sort: 'x', tags: ['vegan', 'low-carb', 'high-protein', 'low-carb'], maxKcal: 150,
    }));

    expect(loadFoodFilters()).toEqual({ sort: 'relevance', tags: ['high-protein', 'low-carb'], maxKcal: null });
  });

  it('falls back to the defaults for stored non-objects', () => {
    sessionStorage.setItem(FOOD_FILTERS_KEY, 'null');
    expect(loadFoodFilters()).toEqual(DEFAULT_FOOD_FILTERS);
    sessionStorage.setItem(FOOD_FILTERS_KEY, '{"tags":"vegetarian"}');
    expect(loadFoodFilters()).toEqual(DEFAULT_FOOD_FILTERS);
  });

  it('counts active filters', () => {
    expect(activeFilterCount(DEFAULT_FOOD_FILTERS)).toBe(0);
    expect(activeFilterCount({ sort: 'protein', tags: ['vegetarian', 'low-fat'], maxKcal: 100 })).toBe(4);
  });

  it('does not throw when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    expect(() => saveFoodFilters(DEFAULT_FOOD_FILTERS)).not.toThrow();
  });
});
