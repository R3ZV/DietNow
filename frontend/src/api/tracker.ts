/** The meal tracker: one day from GET /api/daily-summary (US-08) and logging portions (US-10). */
import { apiFetch } from './client';

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export interface MealEntry {
  id: number;
  /** Absent when the food is gone. */
  foodId?: number;
  foodName: string;
  portionGrams: number;
  nutrition: { caloriesKcal: number };
  /** The food's 0–100 score, as in food search; null when the food is gone. */
  longevityScore?: number | null;
}

export interface NutritionTotals {
  caloriesKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
}

export interface DailySummary {
  accountCreatedOn?: string; // Signup day in the tracker time zone.
  weightKg: number | null;
  /** The day shown, YYYY-MM-DD. */
  date: string;
  /** The whole day, all four meals together. */
  consumed: NutritionTotals;
  targets: NutritionTotals | null;
  remaining: NutritionTotals | null;
  /** Always the four meals, in this order: breakfast, lunch, dinner, snack. */
  meals: {
    mealType: MealType;
    entries: MealEntry[];
    subtotal: { caloriesKcal: number };
    /** The 0–100 score of the whole meal; null when nothing is logged. */
    longevityScore?: number | null;
  }[];
}

/** The portions behind a meal's score: those whose food still exists. */
export const scoredPortions = (entries: MealEntry[]) =>
  entries.flatMap(({ foodId, longevityScore, portionGrams }) =>
    foodId != null && longevityScore != null ? [{ foodId, grams: portionGrams }] : []);

export interface NewMealEntry {
  /** YYYY-MM-DD */
  date: string;
  mealType: MealType;
  foodId: number;
  grams: number;
}

/** Logs a portion; the backend scales the food's per-100 g nutrition to `grams` (US-10). */
export const addMealEntry = (entry: NewMealEntry) =>
  apiFetch('/meals', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  });

/** Removes a logged entry (US-10). */
export const deleteMealEntry = (id: number) => apiFetch(`/meals/${id}`, { method: 'DELETE' });

export interface WeighIn { loggedOn: string; weightKg: number }

export const getWeightHistory = (from: string, to: string, signal: AbortSignal) =>
  apiFetch<{ entries: WeighIn[] }>(`/weights?from=${from}&to=${to}`, { signal });

export const saveWeight = (date: string, weightKg: number) =>
  apiFetch<void>(`/weights/${date}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ weightKg }),
  });

/** Loads the meals of `date` (YYYY-MM-DD); without it, of today in the user's time zone. */
export const getDailySummary = (date?: string, signal?: AbortSignal) =>
  apiFetch<DailySummary>(date ? `/daily-summary?date=${date}` : '/daily-summary', { signal });
