import { createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { FoodScore, MealScore } from '../api/foodScores';
import { FoodScoreBadge, MealScoreBadge } from './LongevityInsight';

beforeAll(() => {
  // jsdom does not implement native modal dialogs.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

const evoo: FoodScore = {
  foodId: 4, name: 'Extra Virgin Olive Oil', score: 92, tier: 'green', source: 'curated', key: 'evoo',
  components: [
    { label: 'Healthy fat profile', points: 48 },
    { label: 'Polyphenols', points: 26 },
    { label: 'Vitamin E & K', points: 18 },
  ],
  tags: [], note: 'Oleocanthal has ibuprofen-like anti-inflammatory action.',
  comparison: { key: 'potato-chips-fried', name: 'Potato chips, fried', score: 12, tier: 'red' },
};

const lunch: MealScore = {
  score: 78, tier: 'green', totalKcal: 500,
  items: [
    { foodId: 3, name: 'Chicken Breast, cooked', grams: 150, kcal: 250, score: 88, tier: 'green', share: 0.5, contribution: 44.4 },
    { foodId: 9, name: 'White Rice, cooked', grams: 200, kcal: 260, score: 55, tier: 'yellow', share: 0.5, contribution: 33.4 },
  ],
};

function mockApi(replies: Record<string, unknown>) {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
    const known = url in replies;
    return new Response(JSON.stringify(known ? replies[url] : { error: { code: 'food_not_found', message: 'food not found' } }),
      { status: known ? 200 : 404, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const openBadge = (score: number) =>
  fireEvent.click(screen.getByRole('button', { name: `Longevity score ${score} — show breakdown` }));

describe('food insight modal', () => {
  it('lists the components that sum to the score, the science note and a comparison', async () => {
    mockApi({ '/api/foods/4/score': evoo });
    render(<FoodScoreBadge foodId={4} name="Extra Virgin Olive Oil" score={92} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    openBadge(92);

    const modal = within(screen.getByRole('dialog', { name: 'Extra Virgin Olive Oil' }));
    const rows = within(await modal.findByRole('list', { name: 'Why this score' })).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual(['Healthy fat profile+48', 'Polyphenols+26', 'Vitamin E & K+18']);
    expect(modal.getByText('92')).toBeInTheDocument();
    expect(modal.getByText(/ibuprofen-like/)).toBeInTheDocument();
    const versus = modal.getByText('vs. Potato chips, fried').parentElement!;
    expect(within(versus).getByLabelText('Longevity score 12')).toHaveClass('bad');
  });

  it('marks points that lower the score', async () => {
    mockApi({ '/api/foods/4/score': { ...evoo, score: 38, components: [{ label: 'Base', points: 48 }, { label: 'Fried', points: -10 }] } });
    render(<FoodScoreBadge foodId={4} name="Chips" score={38} />);
    openBadge(38);

    expect(await screen.findByText('−10')).toHaveClass('bad');
    expect(within(screen.getByRole('dialog')).getByText('38')).toHaveClass('red');
  });

  it('closes with ✕, Escape and a tap on the backdrop, but not a tap inside', async () => {
    mockApi({ '/api/foods/4/score': evoo });
    render(<FoodScoreBadge foodId={4} name="EVOO" score={92} />);
    openBadge(92);
    fireEvent.click(await screen.findByText(/ibuprofen-like/));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    openBadge(92);
    fireEvent.click(screen.getByRole('dialog'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    openBadge(92);
    const dialog = screen.getByRole('dialog');
    fireEvent(dialog, createEvent('cancel', dialog, { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('says so when the breakdown cannot be loaded', async () => {
    mockApi({});
    render(<FoodScoreBadge foodId={4} name="EVOO" score={92} />);
    openBadge(92);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Loading breakdown…')).not.toBeInTheDocument();
  });
});

describe('meal insight modal', () => {
  it('shows whole points per food that add up to the score, and each food opens its own breakdown', async () => {
    const fetchMock = mockApi({ '/api/meal-scores': lunch, '/api/foods/3/score': { ...evoo, name: 'Chicken' } });
    const items = [{ foodId: 3, grams: 150 }, { foodId: 9, grams: 200 }];
    render(<MealScoreBadge name="Lunch" score={78} items={items} />);
    openBadge(78);

    const meal = within(screen.getByRole('dialog', { name: 'Lunch' }));
    const rows = within(await meal.findByRole('list', { name: 'Why this score' })).getAllByRole('listitem');
    // 44.4 + 33.4 rounds to 78, so one food takes the spare point.
    expect(rows.map((row) => row.textContent)).toEqual(['Chicken Breast, cooked+4588', 'White Rice, cooked+3355']);
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ items });

    openBadge(88);
    const food = within(screen.getByRole('dialog', { name: 'Chicken Breast, cooked' }));
    expect(await food.findByText('vs. Potato chips, fried')).toBeInTheDocument();
    const inner = screen.getByRole('dialog', { name: 'Chicken Breast, cooked' });
    fireEvent(inner, createEvent('cancel', inner, { cancelable: true }));
    // Escape closes only the food's modal; the meal stays open behind it.
    expect(screen.getAllByRole('dialog')).toEqual([screen.getByRole('dialog', { name: 'Lunch' })]);
  });
});
