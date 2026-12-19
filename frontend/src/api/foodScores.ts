/**
 * Longevity food scores (#59): one food's breakdown, compact scores for
 * badges, and a meal's combined score. Scores are 0–100.
 */
import { apiFetch } from './client';

export type ScoreTier = 'green' | 'yellow' | 'red';

export interface ScoreComponent {
  label: string;
  /** Signed; the points of a breakdown add up to the score. */
  points: number;
}

export interface ScoreTag {
  label: string;
  kind: 'positive' | 'negative';
}

export interface FoodScore {
  foodId: number;
  name: string;
  score: number;
  tier: ScoreTier;
  source: 'curated' | 'estimated';
  /** Curated list key; absent for estimated scores. */
  key?: string;
  components: ScoreComponent[];
  tags: ScoreTag[];
  note: string;
  comparison: { key: string; name: string; score: number; tier: ScoreTier } | null;
}

export type FoodScoreSummary = Pick<FoodScore, 'foodId' | 'score' | 'tier' | 'source' | 'tags'>;

export interface MealScoreItemInput {
  foodId: number;
  grams: number;
}

export interface MealScore {
  score: number;
  tier: ScoreTier;
  totalKcal: number;
  items: {
    foodId: number;
    name: string;
    grams: number;
    kcal: number;
    score: number;
    tier: ScoreTier;
    share: number;
    contribution: number;
  }[];
}

/** Same thresholds as the backend: green ≥ 70, yellow 40–69, red < 40. */
export function scoreTier(score: number): ScoreTier {
  if (score >= 70) return 'green';
  if (score >= 40) return 'yellow';
  return 'red';
}

export const getFoodScore = (id: number, signal?: AbortSignal): Promise<FoodScore> =>
  apiFetch<FoodScore>(`/foods/${id}/score`, { signal });

export async function getFoodScores(ids: number[]): Promise<FoodScoreSummary[]> {
  if (ids.length === 0) return [];
  const body = await apiFetch<{ scores: FoodScoreSummary[] }>(`/food-scores?ids=${ids.join(',')}`);
  return body.scores;
}

export const scoreMeal = (items: MealScoreItemInput[]) =>
  apiFetch<MealScore>('/meal-scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
