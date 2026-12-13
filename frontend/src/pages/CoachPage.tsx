import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { askCoach, clearCoachMessages, getCoachMessages, type ChatMessage, type Step } from '../api/coach';
import { ApiError, errorMessage } from '../api/client';
import { FridgePrompt } from '../components/FridgePrompt';
import { RecipeCard } from '../components/RecipeCard';
import { ToolSteps } from '../components/ToolSteps';
import './CoachPage.css';

/** A message not saved yet: the question just sent, or the answer streaming in. */
const unsaved = (role: ChatMessage['role'], content: string): ChatMessage => ({ id: 0, role, content, createdAt: '' });

/**
 * The quick prompts under the chat (mock section 6): label shown, prompt sent.
 * The fridge chip sends nothing: it opens a form for the foods the user has (US-17).
 */
const quickPrompts = [
  ['Recipe from my fridge', null],
  ['High-protein breakfast', 'Suggest a high-protein breakfast that fits my day.'],
  ['What am I missing?', 'What is my eating missing today?'],
] as const;

/** Same limit as the backend (coach.MaxMessageChars). */
const MAX_CHARS = 1000;

// The model sometimes writes **bold** although the prompt asks for plain text.
// Stripping the whole text on every render also catches a "**" split across
// two streamed pieces, and cleans answers saved earlier.
const withoutBold = (text: string) => text.replace(/\*\*/g, '');

/** Puts a tool call in the list: a done step replaces its running one (same id). */
const withStep = (steps: Step[] = [], step: Step) =>
  steps.some((s) => s.id === step.id) ? steps.map((s) => (s.id === step.id ? step : s)) : [...steps, step];

/**
 * The Coach tab (US-14, mock section 6): a chat with the AI nutrition assistant.
 * The conversation is loaded from the server, so it is still there after leaving
 * the tab; answers appear word by word while the model writes them, after the
 * tool calls it makes (shown live, then folded), and a suggested recipe comes
 * as a card to log or save (US-16).
 */
export function CoachPage() {
  const navigate = useNavigate();
  const [bubbles, setBubbles] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fridgeOpen, setFridgeOpen] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    getCoachMessages()
      .then(({ messages }) => {
        if (!cancelled) setBubbles(messages);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) navigate('/login', { replace: true });
        else setError(errorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  // Braces matter: Chromium's scrollIntoView returns a Promise, and an effect must
  // return nothing or a cleanup function.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [bubbles]);

  async function send(question: string) {
    const text = question.trim();
    if (!text || pending) return;
    setPending(true);
    setError(null);
    setDraft('');
    setBubbles((all) => [...all, unsaved('user', text), unsaved('assistant', '')]);
    // The answer streaming in is always the last bubble.
    const updateLast = (change: (last: ChatMessage) => ChatMessage) =>
      setBubbles((all) => [...all.slice(0, -1), change(all[all.length - 1])]);
    try {
      const answer = await askCoach(text, {
        onText: (piece) => updateLast((last) => ({ ...last, content: last.content + piece })),
        onStep: (step) => updateLast((last) => ({ ...last, steps: withStep(last.steps, step) })),
      });
      updateLast((last) => ({ ...answer, steps: last.steps })); // now with its id and recipe card
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        navigate('/login', { replace: true });
        return;
      }
      // Nothing was saved, so drop the exchange and give the question back.
      setBubbles((all) => all.slice(0, -2));
      setDraft(text);
      setError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  async function newChat() {
    try {
      await clearCoachMessages();
      setBubbles([]);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) navigate('/login', { replace: true });
      else setError(errorMessage(err));
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send(draft);
  }

  return (
    <section className="coach">
      <header className="coach-head">
        <h1>Coach</h1>
        {bubbles.length > 0
          ? <button type="button" disabled={pending} onClick={() => void newChat()}>New chat</button>
          : <span className="muted">AI nutrition assistant</span>}
      </header>

      <div className="chat" role="log" aria-label="Conversation">
        {bubbles.length === 0 && !error && (
          <p className="muted">Ask about meals, recipes, or what still fits your day.</p>
        )}
        {bubbles.map((bubble, i) => bubble.role === 'user'
          ? <p key={i} className="msg user">{bubble.content}</p>
          : (
            <div key={i} className="msg ai">
              {bubble.steps && <ToolSteps steps={bubble.steps} live={bubble.id === 0} />}
              {bubble.content
                ? <p>{withoutBold(bubble.content)}</p>
                : bubble.id === 0 && !bubble.steps?.some((s) => !s.done) && (
                  <span className="typing" role="status" aria-label="Coach is typing"><i /><i /><i /></span>
                )}
              {bubble.recipe && <RecipeCard id={bubble.id} recipe={bubble.recipe} saved={Boolean(bubble.savedAt)} />}
            </div>
          ))}
        <div ref={end} />
      </div>

      {error && <p role="alert" className="status-error">{error}</p>}

      {fridgeOpen && (
        <FridgePrompt
          disabled={pending}
          onSend={(message) => {
            setFridgeOpen(false);
            void send(message);
          }}
          onClose={() => setFridgeOpen(false)}
        />
      )}

      <div className="quick-prompts">
        {quickPrompts.map(([label, prompt]) => (
          <button
            key={label}
            type="button"
            disabled={pending}
            onClick={() => (prompt ? void send(prompt) : setFridgeOpen((open) => !open))}
          >
            {label}
          </button>
        ))}
      </div>

      <form className="chat-input" onSubmit={submit}>
        <input
          aria-label="Message the Coach"
          placeholder="Ask anything…"
          value={draft}
          maxLength={MAX_CHARS}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" aria-label="Send" disabled={pending}>↑</button>
      </form>
    </section>
  );
}
