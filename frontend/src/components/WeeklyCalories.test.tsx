import { render, screen } from '@testing-library/react';
import { mockFetch } from '../test/helpers';
import { WeeklyCalories } from './WeeklyCalories';

/** A /api/daily-summary response with `caloriesKcal` consumed and no meals. */
const day = (caloriesKcal: number) => ({
  date: '2026-11-16',
  consumed: { caloriesKcal, proteinG: 0, carbsG: 0, fatG: 0 },
  meals: [],
});

describe('weekly calories chart', () => {
  it('keeps the goal line and label painted over bars that pass the goal', async () => {
    // Every day of the week sits above the 2,450 goal, like an over-budget week.
    mockFetch(200, day(2600));

    render(<WeeklyCalories day="2026-11-16" goalKcal={2450} />);

    const chart = await screen.findByRole('img', { name: /7 days ending 2026-11-16/ });
    const goalLine = chart.querySelector('line');
    const goalText = chart.querySelector('text');
    expect(goalLine).not.toBeNull();
    expect(goalText).toHaveTextContent('goal 2,450');
    for (const bar of chart.querySelectorAll('rect')) {
      // The overlay must come after every bar in the document, so it paints on top.
      expect(bar.compareDocumentPosition(goalLine!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(bar.compareDocumentPosition(goalText!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('shows one card per day even when a day fails to load', async () => {
    // One of the seven daily summaries fails; the others must still be charted.
    const fetchMock = mockFetch(500, { error: { code: 'internal', message: 'boom' } });
    fetchMock.mockImplementation(async (url: string) =>
      new Response(
        url === '/api/daily-summary?date=2026-11-16'
          ? JSON.stringify(day(2600))
          : JSON.stringify({ error: { code: 'internal', message: 'boom' } }),
        { status: url === '/api/daily-summary?date=2026-11-16' ? 200 : 500, headers: { 'Content-Type': 'application/json' } },
      ));

    render(<WeeklyCalories day="2026-11-16" goalKcal={2450} />);

    const chart = await screen.findByRole('img', { name: /7 days ending 2026-11-16/ });
    expect(chart.querySelectorAll('rect')).toHaveLength(1); // only the viewed day loaded
    expect(await screen.findByText('1')).toBeInTheDocument(); // days logged
  });
});
