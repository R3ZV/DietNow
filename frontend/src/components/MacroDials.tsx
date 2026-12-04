import type { CSSProperties } from 'react';
import type { NutritionTotals } from '../api/tracker';
import './MacroDials.css';

const dials = [
  { key: 'proteinG', label: 'Protein', className: '' },
  { key: 'fatG', label: 'Fat', className: 'fat' },
  { key: 'carbsG', label: 'Carbs', className: 'carbs' },
] as const;

const grams = (value: number) => Math.round(value);

/**
 * The Protein / Fat / Carbs dials of the Today screen (mock section 3): each ring
 * fills to the consumed share of the target and switches to the danger colour once
 * the target is passed.
 */
export function MacroDials({ consumed, targets }: { consumed: NutritionTotals; targets: NutritionTotals | null }) {
  return (
    <div className="tiles" role="group" aria-label="Macros">
      {dials.map(({ key, label, className }) => {
        const target = targets?.[key];
        const amount = consumed[key];
        const hasTarget = target != null && target > 0;
        const percent = hasTarget ? Math.round((amount / target) * 100) : 0;
        return (
          <div className={`tile ${className}`} key={key}>
            <div
              className={hasTarget && amount > target ? 'ring over' : 'ring'}
              style={{ '--pct': Math.min(percent, 100) } as CSSProperties}
            >
              <i>{hasTarget ? `${Math.min(percent, 100)}%` : '—'}</i>
            </div>
            <h3>{label}</h3>
            <p>{hasTarget ? `${grams(amount)} / ${grams(target)} g` : `${grams(amount)} g`}</p>
          </div>
        );
      })}
    </div>
  );
}
