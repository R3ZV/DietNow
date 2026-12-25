/** Food lookup (US-09), from GET /api/foods, with optional filters (#62). */
import { apiFetch } from './client';
import type { ScoreTag } from './foodScores';

export interface Food {
  id: number;
  name: string;
  favorite?: boolean;
  longevityScore?: number;
  /** USDA category, e.g. "Legumes and Legume Products"; absent for seeded and private foods. */
  foodCategory?: string;
  /** Per 100 g. */
  nutrition: { caloriesKcal: number; proteinG: number; carbsG: number; fatG: number };
}

/** Order within each relevance tier: protein = most first, calories = fewest first. */
export type FoodSort = 'relevance' | 'protein' | 'calories';
export type DietTag = 'high-protein' | 'vegetarian' | 'low-fat' | 'low-carb';
/** Every diet tag, in the order the API and the filter sheet use. */
export const DIET_TAGS: DietTag[] = ['high-protein', 'vegetarian', 'low-fat', 'low-carb'];
/** Only foods with fewer kcal per 100 g; null = no limit. */
export type MaxKcal = 100 | 200 | 400 | null;

export interface FoodFilters {
  sort: FoodSort;
  tags: DietTag[];
  maxKcal: MaxKcal;
}

export const DEFAULT_FOOD_FILTERS: FoodFilters = { sort: 'relevance', tags: [], maxKcal: null };

/** Finds foods whose name matches `query` (2-100 characters, checked by the backend). */
export const searchFoods = (query: string, filters: FoodFilters = DEFAULT_FOOD_FILTERS) => {
  let path = `/foods?q=${encodeURIComponent(query)}`;
  if (filters.sort !== 'relevance') path += `&sort=${filters.sort}`;
  const tags = DIET_TAGS.filter((tag) => filters.tags.includes(tag));
  if (tags.length > 0) path += `&tags=${tags.join(',')}`;
  if (filters.maxKcal !== null) path += `&maxKcal=${filters.maxKcal}`;
  return apiFetch<{ foods: Food[] }>(path);
};

/** A packaged product from Open Food Facts; it is logged and saved like any other food. */
export interface ScannedFood extends Food {
  brand?: string;
  /** Grams of one serving; absent when the product does not say. */
  servingG?: number;
  /** What one serving is called, e.g. "bar". */
  servingUnit?: string;
  tags: ScoreTag[];
}

/** Finds a packaged product by its EAN/UPC barcode; 404 when Open Food Facts lacks it. */
export const getFoodByBarcode = (code: string) =>
  apiFetch<{ food: ScannedFood }>(`/foods/barcode/${encodeURIComponent(code)}`);
