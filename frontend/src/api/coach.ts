// The Coach chat API (US-14) and its recipe cards (US-16). The backend builds
// the prompt from the user's day; the browser only sends the question.
import { API_BASE, ApiError, apiFetch, toApiError } from './client';
import type { MealType, NutritionTotals } from './tracker';

/** A recipe card. The server computed the names and totals from the food catalog. */
export interface Recipe {
  name: string;
  mealType: MealType;
  minutes: number;
  ingredients: { foodId: number; name: string; grams: number }[];
  steps: string[];
  total: NutritionTotals;
}

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  recipe?: Recipe | null;
  savedAt?: string | null; // set while the recipe is in Favorites
  createdAt: string;
}

export const getCoachMessages = () => apiFetch<{ messages: ChatMessage[] }>('/coach/messages');

/** New chat: the conversation leaves the chat and the Coach's memory; Favorites keep their recipes. */
export const clearCoachMessages = () => apiFetch('/coach/messages', { method: 'DELETE' });

/** The saved recipe answers, newest first (the Favorites tab). */
export const getSavedRecipes = () => apiFetch<{ messages: ChatMessage[] }>('/coach/saved');

/** "Add to today": logs every food of the answer's recipe into today's meal. */
export const logRecipe = (messageId: number) => apiFetch(`/coach/messages/${messageId}/log`, { method: 'POST' });

/** Saves the answer's recipe in Favorites, or takes it out. */
export const setRecipeSaved = (messageId: number, saved: boolean) =>
  apiFetch(`/coach/messages/${messageId}/saved`, { method: saved ? 'PUT' : 'DELETE' });

type CoachEvent = { text: string } | { done: ChatMessage } | { error: string };

/**
 * Asks the Coach. The answer streams as NDJSON, one event per line: onText gets
 * each piece of text as the model writes it, and the saved answer (with its id
 * and recipe card) is returned at the end. Throws an ApiError when the question
 * is refused (limit reached, Coach off) or the answer fails midway.
 */
export async function askCoach(message: string, onText: (text: string) => void): Promise<ChatMessage> {
  const res = await fetch(`${API_BASE}/coach/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });
  if (!res.ok) throw await toApiError(res);
  const reader = res.body!.getReader(); // a 200 always has a body
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    // stream: true keeps a letter split across two reads (ă, ț) intact.
    buffer += decoder.decode(value, { stream: !done });
    const lines = buffer.split('\n');
    buffer = lines.pop()!; // a line still being received
    for (const line of lines.filter(Boolean)) {
      const event = JSON.parse(line) as CoachEvent;
      if ('text' in event) onText(event.text);
      else if ('done' in event) return event.done;
      else throw new ApiError(502, 'coach_failed', event.error);
    }
    if (done) throw new Error('the answer was cut off');
  }
}
