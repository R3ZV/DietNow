import { scoreTier } from '../api/foodScores';
import './ScoreBadge.css';

const tierClass = { green: 'good', yellow: 'mid', red: 'bad' } as const;

/** A 0–100 longevity score, coloured by tier. With onClick it opens a breakdown. */
export function ScoreBadge({ score, onClick }: { score: number; onClick?: () => void }) {
  const value = Math.min(100, Math.max(0, Math.round(score)));
  const className = `score-badge ${tierClass[scoreTier(value)]}`;
  if (onClick) {
    return (
      <button type="button" className={className} aria-label={`Longevity score ${value} — show breakdown`} onClick={onClick}>
        {value}
      </button>
    );
  }
  return <span className={className} aria-label={`Longevity score ${value}`}>{value}</span>;
}
