import { fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { Recipe } from '../api/coach';
import { RecipeCard } from './RecipeCard';

const recipe: Recipe = {
  name: 'Oat and chicken bowl', mealType: 'dinner', minutes: 15,
  ingredients: [{ foodId: 1, name: 'Rolled Oats', grams: 80 }, { foodId: 3, name: 'Chicken Breast, cooked', grams: 150 }],
  steps: ['Cook the oats.', 'Slice the chicken on top.'],
  total: { caloriesKcal: 558.7, proteinG: 59.5, carbsG: 53, fatG: 10.9 },
};

/** Answers every call with `res()` and returns the mock to inspect the calls. */
function mockFetch(res: () => Response) {
  const fetchMock = vi.fn(async () => res());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const calls = (fetchMock: ReturnType<typeof mockFetch>) =>
  fetchMock.mock.calls.map((call) => {
    const [url, init] = call as unknown as [string, RequestInit | undefined];
    return `${init?.method ?? 'GET'} ${url}`;
  });

describe('Recipe card (US-16, issue #79)', () => {
  it('shows the totals, and the ingredients and steps one tap away', () => {
    render(<RecipeCard id={2} recipe={recipe} saved={false} />);

    const card = screen.getByRole('article', { name: 'Oat and chicken bowl' });
    expect(card).toHaveTextContent('559 kcal · P 60 g · F 11 g · C 53 g · 2 steps, 15 min');
    const details = within(card).getByText('Ingredients and steps').closest('details');
    expect(details).not.toHaveAttribute('open');
    expect(within(card).getByText('Rolled Oats, 80 g')).toBeInTheDocument();
    expect(within(card).getByText('Slice the chicken on top.')).toBeInTheDocument();
    expect(card).not.toHaveTextContent('Uses what you have');
  });

  it('shows which of the user\'s foods a fridge recipe uses, and its pantry staples (US-17)', () => {
    const fridge: Recipe = {
      name: 'Spinach cottage cheese scramble on toast', mealType: 'breakfast', minutes: 12,
      ingredients: [
        { foodId: 101, name: 'Egg, whole, raw', grams: 100 },
        { foodId: 4, name: 'Extra Virgin Olive Oil', grams: 5, pantry: true },
      ],
      steps: ['Scramble the eggs in the oil.'],
      total: { caloriesKcal: 187.2, proteinG: 12.6, carbsG: 0.7, fatG: 14.5 },
      onHand: ['eggs', 'cottage cheese', 'spinach', 'whole-wheat toast'],
    };
    render(<RecipeCard id={2} recipe={fridge} saved={false} />);

    const card = screen.getByRole('article', { name: fridge.name });
    const uses = within(card).getByText('Uses what you have: eggs, cottage cheese, spinach, whole-wheat toast');
    expect(uses.closest('details')).toBeNull(); // seen without opening the details
    expect(within(card).getByText('Extra Virgin Olive Oil, 5 g · pantry staple')).toBeInTheDocument();
    expect(within(card).getByText('Egg, whole, raw, 100 g')).toBeInTheDocument();
  });

  it('shows the score, its reasons, the budget and how each gap closes (US-22)', () => {
    const scored: Recipe = {
      ...recipe,
      longevityScore: 82,
      tags: [{ label: 'fiber from broccoli', kind: 'positive' }, { label: 'refined carbs from white rice', kind: 'negative' }],
      budget: { remaining: { caloriesKcal: 910, proteinG: 79, carbsG: 110, fatG: 35 }, over: [] },
      closes: [
        { key: 'omega3', label: 'Omega-3', unit: 'g', amount: 3.8, beforePercent: 6, afterPercent: 241, foods: ['salmon'] },
        { key: 'polyphenols', label: 'Polyphenols', unit: 'mg', amount: 496, beforePercent: 0, afterPercent: 76, foods: ['blueberries', 'broccoli'] },
        { key: 'vitaminC', label: 'Vitamin C', unit: 'mg', amount: 163, beforePercent: 0, afterPercent: 181, foods: ['broccoli'] },
        { key: 'fiber', label: 'Fiber', unit: 'g', amount: 8.3, beforePercent: 18, afterPercent: 45, foods: ['broccoli'] },
      ],
    };
    render(<RecipeCard id={2} recipe={scored} saved={false} />);

    const card = within(screen.getByRole('article', { name: recipe.name }));
    expect(card.getByRole('button', { name: 'Longevity score 82 — show breakdown' })).toHaveTextContent('82');
    expect(card.getByText('fiber from broccoli')).not.toHaveClass('bad');
    expect(card.getByText('refined carbs from white rice')).toHaveClass('bad');
    expect(card.getByText('Fits what you have left: 910 kcal · P 79 g · F 35 g · C 110 g')).toBeInTheDocument();

    const verdicts = within(card.getByRole('list', { name: 'How it closes your gaps' })).getAllByRole('listitem');
    expect(verdicts).toHaveLength(3); // the rest are named in one line
    expect(verdicts[0]).toHaveTextContent('Omega-3+3.8 g from salmon: 6% → 241% of your daily target');
    expect(verdicts[1]).toHaveTextContent('Polyphenols+496 mg from blueberries and broccoli: 0% → 76% of your daily target');
    expect(card.getByText('Also helps with Fiber.')).toBeInTheDocument();
  });

  it('says which targets were already used up', () => {
    const over: Recipe = { ...recipe, budget: { remaining: { caloriesKcal: 300, proteinG: 20, carbsG: 30, fatG: -4 }, over: ['fat'] } };
    render(<RecipeCard id={2} recipe={over} saved={false} />);
    expect(screen.getByText("Today's fat target was already used up.")).toBeInTheDocument();
    expect(screen.queryByText(/Fits what you have left/)).not.toBeInTheDocument();
  });

  it('shows a card stored before scores without empty sections', () => {
    render(<RecipeCard id={2} recipe={recipe} saved={false} />);
    expect(screen.queryByLabelText(/Longevity score/)).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'How it closes your gaps' })).not.toBeInTheDocument();
  });

  it('adds the recipe to today and confirms it', async () => {
    const fetchMock = mockFetch(() => new Response(JSON.stringify({ entries: [] }), { status: 201 }));
    render(<RecipeCard id={2} recipe={recipe} saved={false} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add to today' }));

    expect(await screen.findByRole('button', { name: 'Added to dinner' })).toBeDisabled();
    expect(calls(fetchMock)).toEqual(['POST /api/coach/messages/2/log']);
  });

  it('shows why the recipe could not be added', async () => {
    mockFetch(() => new Response(JSON.stringify({ error: { code: 'recipe_outdated', message: 'a food in this recipe is no longer available' } }), { status: 409 }));
    render(<RecipeCard id={2} recipe={recipe} saved={false} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add to today' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('a food in this recipe is no longer available');
    expect(screen.getByRole('button', { name: 'Add to today' })).toBeEnabled();
  });

  it('saves and unsaves the recipe', async () => {
    const fetchMock = mockFetch(() => new Response(null, { status: 204 }));
    render(<RecipeCard id={2} recipe={recipe} saved={false} />);

    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(save);
    expect(await screen.findByRole('button', { name: 'Save', pressed: true })).toBeInTheDocument();
    fireEvent.click(save);
    expect(await screen.findByRole('button', { name: 'Save', pressed: false })).toBeInTheDocument();
    expect(calls(fetchMock)).toEqual(['PUT /api/coach/messages/2/saved', 'DELETE /api/coach/messages/2/saved']);
  });
});
