import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import type { Food } from '../api/foods';
import { FoodResultRow } from './FoodResultRow';

const baseFood: Food = {
  id: 1,
  name: 'Lentils, boiled',
  longevityScore: 85,
  nutrition: { caloriesKcal: 116, proteinG: 9, carbsG: 20.1, fatG: 0.4 },
};

describe('FoodResultRow', () => {
  it('renders the score badge as a non-interactive span when onScore is omitted', () => {
    render(
      <ul>
        <FoodResultRow food={baseFood} favorite={false} pending={false} onFavorite={vi.fn()} />
      </ul>,
    );

    const badge = screen.getByLabelText('Longevity score 85');
    expect(badge.tagName).toBe('SPAN');
    expect(screen.queryByRole('button', { name: /Longevity score/ })).not.toBeInTheDocument();
  });

  it('renders the score badge as a button and calls onScore once on click', () => {
    const onScore = vi.fn();
    render(
      <ul>
        <FoodResultRow food={baseFood} favorite={false} pending={false} onFavorite={vi.fn()} onScore={onScore} />
      </ul>,
    );

    const badgeButton = screen.getByRole('button', { name: 'Longevity score 85 — show breakdown' });
    fireEvent.click(badgeButton);

    expect(onScore).toHaveBeenCalledTimes(1);
  });

  it('does not call onSelect when clicking the score badge', () => {
    const onSelect = vi.fn();
    const onScore = vi.fn();
    render(
      <ul>
        <FoodResultRow
          food={baseFood}
          favorite={false}
          pending={false}
          onFavorite={vi.fn()}
          onSelect={onSelect}
          onScore={onScore}
        />
      </ul>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Longevity score 85 — show breakdown' }));

    expect(onScore).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('renders no score badge when longevityScore is nullish', () => {
    render(
      <ul>
        <FoodResultRow
          food={{ ...baseFood, longevityScore: undefined }}
          favorite={false}
          pending={false}
          onFavorite={vi.fn()}
          onScore={vi.fn()}
        />
      </ul>,
    );

    expect(screen.queryByLabelText(/Longevity score/)).not.toBeInTheDocument();
  });
});
