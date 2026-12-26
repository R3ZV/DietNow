import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { errorMessage } from '../api/client';
import { getFoodScore, scoreMeal, scoreTier, type MealScoreItemInput } from '../api/foodScores';
import { ScoreBadge } from './ScoreBadge';
import { wholePoints } from './wholePoints';
import './LongevityInsight.css';

interface InsightRow {
  label: string;
  points: number;
  /** Shown after the points, e.g. the food's own badge in a meal. */
  extra?: ReactNode;
}

interface Insight {
  score: number;
  rows: InsightRow[];
  note: string;
  comparison?: { name: string; score: number } | null;
}

async function foodInsight(foodId: number): Promise<Insight> {
  const { score, components, note, comparison } = await getFoodScore(foodId);
  return { score, rows: components, note, comparison };
}

async function mealInsight(items: MealScoreItemInput[]): Promise<Insight> {
  const meal = await scoreMeal(items);
  const points = wholePoints(meal.items.map((item) => item.contribution), meal.score);
  return {
    score: meal.score,
    rows: meal.items.map((item, i) => ({
      label: item.name,
      points: points[i],
      extra: <FoodScoreBadge foodId={item.foodId} name={item.name} score={item.score} />,
    })),
    note: 'Each food adds points for its own score and its share of the meal; bigger portions count more. Tap a food’s score to see why it earned it.',
  };
}

/** A food's score badge; tapping it explains the score. */
export function FoodScoreBadge({ foodId, name, score }: { foodId: number; name: string; score: number }) {
  return <InsightBadge name={name} score={score} load={() => foodInsight(foodId)} />;
}

/** The score badge of a meal or recipe; tapping it shows what each food adds. */
export function MealScoreBadge({ name, score, items }: { name: string; score: number; items: MealScoreItemInput[] }) {
  return <InsightBadge name={name} score={score}
    load={() => mealInsight(items.map(({ foodId, grams }) => ({ foodId, grams })))} />;
}

function InsightBadge({ name, score, load }: { name: string; score: number; load: () => Promise<Insight> }) {
  const [open, setOpen] = useState(false);
  return <>
    <ScoreBadge score={score} onClick={() => setOpen(true)} />
    {/* On the body, so the styles of the row or card around the badge do not reach the modal. */}
    {open && createPortal(<InsightModal name={name} score={score} load={load} onClose={() => setOpen(false)} />, document.body)}
  </>;
}

/** Why a score is what it is (mock section 4, "Insight modal"). */
function InsightModal({ name, score, load, onClose }: {
  name: string;
  score: number;
  load: () => Promise<Insight>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [insight, setInsight] = useState<Insight | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The modal explains the score it was opened for, so it loads once.
  const loadOnce = useRef(load);
  const shown = insight?.score ?? score;

  // A layout effect: it closes the dialog while it is still in the page, so the
  // browser hands focus back to the badge.
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadOnce.current()
      .then((loaded) => { if (!cancelled) setInsight(loaded); })
      .catch((err: unknown) => { if (!cancelled) setError(errorMessage(err)); });
    return () => { cancelled = true; };
  }, []);

  return <dialog ref={dialog} className="insight-modal" aria-labelledby={titleId}
    // A food's modal can sit on a meal's; React would pass its Escape on to the meal's too.
    onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onClose(); }}
    // The content fills the dialog, so only a tap on the backdrop hits the dialog itself.
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="insight-content">
      <header>
        <h2 id={titleId}>{name}</h2>
        <button type="button" className="insight-close" aria-label="Close" onClick={onClose}>✕</button>
      </header>
      <p className="insight-score"><b className={scoreTier(shown)}>{shown}</b> <span>longevity score</span></p>
      {error && <p role="alert" className="status-error">{error}</p>}
      {!insight && !error && <p role="status" className="insight-note">Loading breakdown…</p>}
      {insight && <>
        <ul className="why-rows" aria-label="Why this score">
          {insight.rows.map((row, i) => <li key={i}>
            <span className="why-label">{row.label}</span>
            <span className={row.points < 0 ? 'pts bad' : 'pts'}>{row.points < 0 ? `−${-row.points}` : `+${row.points}`}</span>
            {row.extra}
          </li>)}
        </ul>
        <p className="insight-note">{insight.note}</p>
        {insight.comparison && <div className="compare-row">
          <span>vs. {insight.comparison.name}</span>
          <ScoreBadge score={insight.comparison.score} />
        </div>}
      </>}
    </div>
  </dialog>;
}
