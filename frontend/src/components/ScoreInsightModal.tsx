import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { ApiError, errorMessage } from '../api/client';
import { getFoodScore, type FoodScore, type ScoreTier } from '../api/foodScores';
import { ScoreBadge } from './ScoreBadge';
import './ScoreBadge.css';
import './ScoreInsightModal.css';

/** Estimate() emits at most 8 lines; curated breakdowns have ~3–5. */
export const SCORE_COMPONENTS_MAX = 8;
export const SCORE_TAGS_MAX = 6;

type InsightState =
  | { kind: 'loading' }
  | { kind: 'ready'; score: FoodScore }
  | { kind: 'error'; code: 'not_found' | 'failed'; message: string };

const tierClass: Record<ScoreTier, string> = { green: 'good', yellow: 'mid', red: 'bad' };

function signedPoints(points: number) {
  if (points > 0) return `+${points}`;
  if (points < 0) return `\u2212${Math.abs(points)}`;
  return '0';
}

function checkSum(score: FoodScore) {
  if (!import.meta.env.DEV) return;
  const sum = score.components.reduce((total, c) => total + c.points, 0);
  if (sum !== score.score) console.error(`ScoreInsightModal: components sum ${sum} != score ${score.score}`, score);
}

function ScoreRows({ score }: { score: FoodScore }) {
  const rows = score.components.slice(0, SCORE_COMPONENTS_MAX);
  if (rows.length === 0) return null;
  return <ul className="insight-rows">
    {rows.map((row, i) => <li key={i}>
      <span>{row.label}</span>
      <span className={row.points < 0 ? 'insight-neg' : 'insight-pos'}>{signedPoints(row.points)}</span>
    </li>)}
  </ul>;
}

function Tags({ score }: { score: FoodScore }) {
  const tags = score.tags.slice(0, SCORE_TAGS_MAX);
  if (tags.length === 0) return null;
  return <ul className="insight-tags">
    {tags.map((tag, i) => <li key={i} className={tag.kind === 'negative' ? 'insight-neg' : 'insight-pos'}>{tag.label}</li>)}
  </ul>;
}

function Comparison({ score }: { score: FoodScore }) {
  if (score.comparison === null) return null;
  return <p className="insight-compare">
    <span>vs. {score.comparison.name}</span>
    <ScoreBadge score={score.comparison.score} />
  </p>;
}

function Ready({ score }: { score: FoodScore }) {
  return <>
    <div className="insight-head">
      <span className={`score-badge insight-score ${tierClass[score.tier]}`} aria-label={`Longevity score ${score.score}`}>
        {score.score}
      </span>
      {score.source === 'estimated' && <span className="insight-estimated">Estimated</span>}
    </div>
    <ScoreRows score={score} />
    <Tags score={score} />
    {score.note && <p className="insight-note">{score.note}</p>}
    <Comparison score={score} />
  </>;
}

function Body({ state, onRetry }: { state: InsightState; onRetry: () => void }) {
  if (state.kind === 'loading') return <p className="insight-status" aria-live="polite">Loading…</p>;
  if (state.kind === 'ready') return <Ready score={state.score} />;
  return <div className="insight-status">
    <p role="alert" className="status-error">{state.message}</p>
    {state.code === 'failed' && <button type="button" onClick={onRetry}>Retry</button>}
  </div>;
}

function toErrorState(err: unknown): InsightState {
  if (err instanceof ApiError && err.status === 404) {
    return { kind: 'error', code: 'not_found', message: 'Score unavailable for this food.' };
  }
  return { kind: 'error', code: 'failed', message: errorMessage(err) };
}

/** Breakdown of one food's longevity score. Remount (key) to show a different food. */
export function ScoreInsightModal({ foodId, onClose }: { foodId: number; onClose: () => void }) {
  if (!Number.isInteger(foodId) || foodId <= 0) throw new Error(`ScoreInsightModal: invalid foodId ${foodId}`);
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<InsightState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    return () => sheet.close();
  }, []);

  useEffect(() => {
    // One controller per attempt: cleanup aborts it on unmount and before a retry's refetch.
    const controller = new AbortController();
    getFoodScore(foodId, controller.signal).then((score) => {
      if (controller.signal.aborted) return;
      if (score.foodId !== foodId) {
        console.error(`ScoreInsightModal: asked for food ${foodId}, got ${score.foodId}`);
        return;
      }
      checkSum(score);
      setState({ kind: 'ready', score });
    }, (err: unknown) => {
      if (controller.signal.aborted) return;
      setState(toErrorState(err));
    });
    return () => controller.abort();
  }, [foodId, attempt]);

  function retry() {
    setState({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }

  function backdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) onClose();
  }

  const title = state.kind === 'ready' ? state.score.name : 'Longevity score';
  return <dialog ref={dialog} className="insight-modal" aria-labelledby="insight-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={backdropClick}>
    <div className="insight-content">
      <div className="insight-title-row">
        <h2 id="insight-title">{title}</h2>
        <button type="button" className="insight-close" aria-label="Close" onClick={onClose}>✕</button>
      </div>
      <Body state={state} onRetry={retry} />
    </div>
  </dialog>;
}
