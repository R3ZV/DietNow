// The Coach chat API (US-14). The backend builds the prompt from the user's day;
// the browser only sends the question.
import { API_BASE, apiFetch, toApiError } from './client';

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export const getCoachMessages = () => apiFetch<{ messages: ChatMessage[] }>('/coach/messages');

/**
 * Asks the Coach. The answer is plain text streamed while the model writes it;
 * onText gets each piece as it arrives. Throws an ApiError when the question is
 * refused (limit reached, Coach off) before any text arrives.
 */
export async function askCoach(message: string, onText: (text: string) => void) {
  const res = await fetch(`${API_BASE}/coach/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });
  if (!res.ok) throw await toApiError(res);
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    // stream: true keeps a letter split across two pieces (ă, ț) intact.
    onText(decoder.decode(value, { stream: true }));
  }
}
