import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { renderPage } from '../test/helpers';
import { FavoritesPage } from './FavoritesPage';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Answers GET /api/coach/saved with `status` and `body`. */
function mockSaved(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    url === '/api/coach/saved' ? json(status, body) : url === '/api/favorites/foods' ? json(200, { foods: [] }) : json(401, { error: { code: 'unauthorized' } })));
}

const saved = (id: number, name: string) => ({
  id, role: 'assistant', content: '', savedAt: '2026-12-09T20:00:00Z', createdAt: '',
  recipe: {
    name, mealType: 'lunch', minutes: 10, ingredients: [{ foodId: 1, name: 'Rolled Oats', grams: 80 }],
    steps: ['Cook it.'], total: { caloriesKcal: 311, proteinG: 13.5, carbsG: 53, fatG: 5.5 },
  },
});

describe('Favorites (US-16, issue #79)', () => {
  beforeAll(() => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });

  it('lists saved search foods alongside recipes and removes them after confirmation from the server', async () => {
    const food = { id: 3, name: 'Chicken breast', favorite: true, longevityScore: 88,
      nutrition: { caloriesKcal: 165, proteinG: 31, fatG: 3.6, carbsG: 0 } };
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/favorites/foods') return json(200, { foods: [food] });
      if (url === '/api/favorites/foods/3') return json(200, { foodId: 3, favorite: false });
      if (url === '/api/coach/saved') return json(200, { messages: [saved(5, 'Oat bowl')] });
      return json(401, { error: { code: 'unauthorized' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage('/favorites', <FavoritesPage />);
    const foods = within(screen.getByRole('region', { name: 'Saved foods' }));
    const heart = await foods.findByRole('button', { name: 'Favorite Chicken breast', pressed: true });
    expect(foods.getByRole('button', { name: 'Longevity score 88 — show breakdown' })).toBeInTheDocument();
    expect(await screen.findByRole('article', { name: 'Oat bowl' })).toBeInTheDocument();
    fireEvent.click(heart);
    await waitFor(() => expect(foods.queryByRole('button')).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith('/api/favorites/foods/3', expect.objectContaining({ method: 'DELETE' }));
    expect(foods.getByText(/Tap the heart/)).toBeInTheDocument();
  });

  it('lists the saved recipes as cards', async () => {
    mockSaved(200, { messages: [saved(5, 'Oat bowl'), saved(3, 'Tuna pasta')] });
    renderPage('/favorites', <FavoritesPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Favorites' })).toBeInTheDocument();
    const cards = await screen.findAllByRole('article');
    expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual(['Oat bowl', 'Tuna pasta']);
    expect(screen.getAllByRole('button', { name: 'Save', pressed: true })).toHaveLength(2);
  });

  it('says how to save a recipe when there is none', async () => {
    mockSaved(200, { messages: [] });
    renderPage('/favorites', <FavoritesPage />);

    expect(await screen.findByText(/Nothing saved yet/)).toBeInTheDocument();
  });

  it('goes to the login screen without a session', async () => {
    mockSaved(401, { error: { code: 'unauthorized' } });
    renderPage('/favorites', <FavoritesPage />);

    expect(await screen.findByTestId('current-path')).toHaveTextContent('/login');
  });

  it('opens the score insight modal from a favorite food badge and closes it', async () => {
    const food = { id: 3, name: 'Chicken breast', favorite: true, longevityScore: 88,
      nutrition: { caloriesKcal: 165, proteinG: 31, fatG: 3.6, carbsG: 0 } };
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/favorites/foods') return json(200, { foods: [food] });
      if (url === '/api/coach/saved') return json(200, { messages: [] });
      if (url === '/api/foods/3/score') {
        return json(200, {
          foodId: 3, name: 'Chicken breast', score: 88, tier: 'green', source: 'curated',
          components: [{ label: 'Lean protein', points: 88 }], tags: [], note: null, comparison: null,
        });
      }
      return json(401, { error: { code: 'unauthorized' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage('/favorites', <FavoritesPage />);

    const badge = await screen.findByRole('button', { name: 'Longevity score 88 — show breakdown' });
    fireEvent.click(badge);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Chicken breast' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/foods/3/score', expect.anything());

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
