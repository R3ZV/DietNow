import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { ScoreBadge } from './ScoreBadge';

describe('ScoreBadge', () => {
  it('shows the score with its tier class and label', () => {
    render(<ScoreBadge score={92} />);

    const badge = screen.getByLabelText('Longevity score 92');
    expect(badge).toHaveTextContent('92');
    expect(badge).toHaveClass('score-badge', 'good');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it.each([
    [70, 'good'], [69, 'mid'], [40, 'mid'], [39, 'bad'],
  ])('gives %d the %s class', (score, cls) => {
    render(<ScoreBadge score={score} />);

    expect(screen.getByText(String(score))).toHaveClass('score-badge', cls);
  });

  it.each([
    [77.6, '78'], [140, '100'], [-5, '0'],
  ])('rounds and clamps %d to %s', (score, shown) => {
    render(<ScoreBadge score={score} />);

    expect(screen.getByLabelText(`Longevity score ${shown}`)).toHaveTextContent(shown);
  });

  it('is a button that calls onClick once per click', () => {
    const onClick = vi.fn();
    render(<ScoreBadge score={92} onClick={onClick} />);

    const button = screen.getByRole('button', { name: 'Longevity score 92 — show breakdown' });
    expect(button).toHaveClass('score-badge', 'good');
    fireEvent.click(button);

    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
