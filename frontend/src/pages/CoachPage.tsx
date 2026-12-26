import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { askCoach, clearCoachMessages, getCoachMessages, getGapRecipes, type ChatMessage, type Step } from '../api/coach';
import { ApiError, errorMessage } from '../api/client';
import { FridgePrompt } from '../components/FridgePrompt';
import { amountOf, getHealthspan, type HealthMetric, type Healthspan } from '../api/healthspan';
import { RecipeCard } from '../components/RecipeCard';
import { ToolSteps } from '../components/ToolSteps';
import './CoachPage.css';

/** What the chat shows: a message, or an answer that is a gap analysis (US-21, never stored). */
type Bubble = ChatMessage & { gap?: Healthspan };

/** A message not saved yet: the question just sent, or the answer streaming in. */
const unsaved = (role: ChatMessage['role'], content: string): Bubble => ({ id: 0, role, content, createdAt: '' });

/**
 * The quick prompts under the chat (mock section 6): label shown, prompt sent.
 * The fridge chip sends nothing: it opens a form for the foods the user has (US-17).
 */
const quickPrompts = [
  ['Recipe from my fridge', null],
  ['High-protein breakfast', 'Suggest a high-protein breakfast that fits my day.'],
] as const;

/** The health-span prompt (US-21): not a chat question, it reads today's gap analysis. */
const GAP_PROMPT = '📊 What am I missing?';

/** The recipe prompt (US-22): curated recipes that close today's gaps, picked by the server. */
const GAP_RECIPES_PROMPT = '🌿 Recipes for my gaps';

/** Same limit as the backend (coach.MaxMessageChars). */
const MAX_CHARS = 1000;

// The model sometimes writes **bold** although the prompt asks for plain text.
// Stripping the whole text on every render also catches a "**" split across
// two streamed pieces, and cleans answers saved earlier.
const withoutBold = (text: string) => text.replace(/\*\*/g, '');

/** Puts a tool call in the list: a done step replaces its running one (same id). */
const withStep = (steps: Step[] = [], step: Step) =>
  steps.some((s) => s.id === step.id) ? steps.map((s) => (s.id === step.id ? step : s)) : [...steps, step];

/** Joins labels the way a sentence would: "a", "a and b", "a, b and c". */
const list = (labels: string[]) =>
  labels.length <= 1 ? labels.join('') : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;

/**
 * The health-span gap analysis (US-21): what today's logged foods are missing
 * according to longevity research, with example foods for each gap.
 */
export function GapAnalysis({ report }: { report: Healthspan }) {
  const byKey = new Map(report.metrics.map((metric) => [metric.key, metric]));
  const gaps = report.gaps.map((key) => byKey.get(key)).filter((m): m is HealthMetric => !!m);
  const near = report.metrics.filter((metric) => metric.status === 'near');
  const over = report.metrics.filter((metric) => metric.status === 'high');
  const { score, level } = report.compliance;

  if (report.foodsLogged === 0) {
    return <p>You haven't logged any food today yet. Log a meal and I'll check it against longevity research.</p>;
  }

  return (
    <div className="gap-analysis">
      <p>
        Health-span compliance today: <b>{score}/100</b> ({level}).{' '}
        {gaps.length > 0
          ? <>You're missing <b>{list(gaps.map((metric) => metric.label))}</b>.</>
          : <>Great job — you're covering the longevity nutrients research points to.</>}
      </p>
      {gaps.length > 0 && (
        <ul aria-label="Missing nutrients">
          {gaps.map((metric) => (
            <li key={metric.key}>
              <b>{metric.label}</b> <span className="gap-amount">{amountOf(metric)} · {metric.percent}%</span>
              <small>{metric.research}</small>
              <span className="tag">Try: {metric.foods.join(', ')}</span>
            </li>
          ))}
        </ul>
      )}
      {near.length > 0 && <p>Almost there: {list(near.map((metric) => `${metric.label} (${metric.percent}%)`))}.</p>}
      {over.map((metric) => (
        <p key={metric.key} className="gap-over">
          {metric.label} is over the daily limit ({amountOf(metric)}). {metric.research}
        </p>
      ))}
    </div>
  );
}

/**
 * The Coach tab (US-14, mock section 6): a chat with the AI nutrition assistant.
 * The conversation is loaded from the server, so it is still there after leaving
 * the tab; answers appear word by word while the model writes them, after the
 * tool calls it makes (shown live, then folded), and a suggested recipe comes
 * as a card to log or save (US-16). The 📊 prompt shows the health-span gap
 * analysis of today's logged foods (US-21), and the 🌿 prompt recipes that close
 * those gaps (US-22).
 */
export function CoachPage() {
  const navigate = useNavigate();
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fridgeOpen, setFridgeOpen] = useState(false);
  const [gapPending, setGapPending] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    getCoachMessages()
      .then(({ messages }) => {
        if (!cancelled && Array.isArray(messages)) setBubbles(messages);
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
    if (!text || pending || gapPending) return;
    setPending(true);
    setError(null);
    setDraft('');
    setBubbles((all) => [...all, unsaved('user', text), unsaved('assistant', '')]);
    // The answer streaming in is always the last bubble.
    const updateLast = (change: (last: Bubble) => Bubble) =>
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

  /** Posts a gap prompt in the chat; `load` returns the bubbles that replace it. */
  async function askGaps(question: string, load: () => Promise<Bubble[]>) {
    if (pending || gapPending) return;
    setGapPending(true);
    setError(null);
    setBubbles((all) => [...all, unsaved('user', question)]);
    try {
      const answer = await load();
      setBubbles((all) => [...all.slice(0, -1), ...answer]);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        navigate('/login', { replace: true });
        return;
      }
      setBubbles((all) => all.slice(0, -1)); // drop the question again
      setError(errorMessage(err));
    } finally {
      setGapPending(false);
    }
  }

  /** The 📊 prompt: today's gap analysis (US-21). */
  const askMissing = () => askGaps('What am I missing?', async () => {
    const gap = await getHealthspan();
    return [unsaved('user', 'What am I missing?'), { ...unsaved('assistant', ''), gap }];
  });

  /** The 🌿 prompt: recipes for today's gaps, stored by the server like any answer (US-22). */
  const askGapRecipes = () => askGaps('Suggest recipes for my gaps.', async () => (await getGapRecipes()).messages);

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
          ? <button type="button" disabled={pending || gapPending} onClick={() => void newChat()}>New chat</button>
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
                : bubble.id === 0 && !bubble.gap && !bubble.steps?.some((s) => !s.done) && (
                  <span className="typing" role="status" aria-label="Coach is typing"><i /><i /><i /></span>
                )}
              {bubble.recipe && <RecipeCard id={bubble.id} recipe={bubble.recipe} saved={Boolean(bubble.savedAt)} />}
              {bubble.gap && <GapAnalysis report={bubble.gap} />}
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
            disabled={pending || gapPending}
            onClick={() => (prompt ? void send(prompt) : setFridgeOpen((open) => !open))}
          >
            {label}
          </button>
        ))}
        <button type="button" disabled={pending || gapPending} onClick={() => void askMissing()}>
          {GAP_PROMPT}
        </button>
        <button type="button" disabled={pending || gapPending} onClick={() => void askGapRecipes()}>
          {GAP_RECIPES_PROMPT}
        </button>
      </div>

      <form className="chat-input" onSubmit={submit}>
        <input
          aria-label="Message the Coach"
          placeholder="Ask anything…"
          value={draft}
          maxLength={MAX_CHARS}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" aria-label="Send" disabled={pending || gapPending}>↑</button>
      </form>
    </section>
  );
}
