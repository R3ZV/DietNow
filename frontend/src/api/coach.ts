// The Coach chat API (US-14) and its recipe cards (US-16). The backend builds
// the prompt from the user's day; the browser only sends the question.
import { API_BASE, ApiError, apiFetch, toApiError } from './client';
import type { MealType, NutritionTotals } from './tracker';

/** A recipe card. The server computed the names and totals from the food catalog. */
export interface Recipe {
  name: string;
  mealType: MealType;
  minutes: number;
  /** pantry marks a staple added to a fridge recipe (US-17). */
  ingredients: { foodId: number; name: string; grams: number; pantry?: boolean }[];
  steps: string[];
  total: NutritionTotals;
  /** A fridge recipe (US-17): the user's own foods it uses, in their words. */
  onHand?: string[];
  // US-22, all computed by the server; missing on cards stored before it.
  /** The meal score of the ingredients: the number the logged meal shows. */
  longevityScore?: number;
  tags?: { label: string; kind: 'positive' | 'negative' }[];
  /** The gaps of the day it was suggested on, and how far it closes each. */
  closes?: GapClosure[];
  /** What was left that day; `over` names the targets already used up. */
  budget?: { remaining: NutritionTotals; over: string[] };
}

export interface GapClosure {
  key: string;
  label: string;
  unit: string;
  amount: number;
  /** Percent of the daily target, without and with the recipe. */
  beforePercent: number;
  afterPercent: number;
  foods: string[];
}

/** One tool call of an answer, as the server reports it while the answer streams. */
export interface Step {
  id: string;
  name: string; // search_foods or show_recipe
  input: string; // the food searched, or the recipe's name
  done: boolean;
  ok: boolean;
  result?: string; // "5 foods", "no match", "572 kcal"
}

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  recipe?: Recipe | null;
  savedAt?: string | null; // set while the recipe is in Favorites
  createdAt: string;
  steps?: Step[]; // only in this browser, for answers given since the page opened
}

export const getCoachMessages = () => apiFetch<{ messages: ChatMessage[] }>('/coach/messages');

/** Recipes that close today's longevity gaps (US-22): the stored question and answers, one card each. */
export const getGapRecipes = () => apiFetch<{ messages: ChatMessage[] }>('/coach/gap-recipes', { method: 'POST' });

/** New chat: the conversation leaves the chat and the Coach's memory; Favorites keep their recipes. */
export const clearCoachMessages = () => apiFetch('/coach/messages', { method: 'DELETE' });

/** The saved recipe answers, newest first (the Favorites tab). */
export const getSavedRecipes = () => apiFetch<{ messages: ChatMessage[] }>('/coach/saved');

/** "Add to today": logs every food of the answer's recipe into today's meal. */
export const logRecipe = (messageId: number) => apiFetch(`/coach/messages/${messageId}/log`, { method: 'POST' });

/** Saves the answer's recipe in Favorites, or takes it out. */
export const setRecipeSaved = (messageId: number, saved: boolean) =>
  apiFetch(`/coach/messages/${messageId}/saved`, { method: saved ? 'PUT' : 'DELETE' });

/** What the chat does while an answer streams in. */
export interface AnswerHandlers {
  onText: (text: string) => void;
  onStep: (step: Step) => void;
}

/**
 * Asks the Coach. The answer streams as server-sent events: onText gets each
 * piece of text as the model writes it, onStep each tool call when it starts
 * and when it is done, and the saved answer (with its id and recipe card) is
 * returned at the end. Throws an ApiError when the question is refused (limit
 * reached, Coach off) or the answer fails midway.
 */
export async function askCoach(message: string, { onText, onStep }: AnswerHandlers): Promise<ChatMessage> {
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
    const events = buffer.split('\n\n');
    buffer = events.pop()!; // an event still being received
    for (const event of events) {
      // The server writes each event as "event: <name>" and one "data: <json>" line.
      const name = /^event: (.*)$/m.exec(event)?.[1];
      const data: unknown = JSON.parse(/^data: (.*)$/m.exec(event)![1]);
      if (name === 'text') onText((data as { text: string }).text);
      else if (name === 'tool') onStep(data as Step);
      else if (name === 'done') return data as ChatMessage;
      else throw new ApiError(502, 'coach_failed', (data as { error: string }).error);
    }
    if (done) throw new Error('the answer was cut off');
  }
}
