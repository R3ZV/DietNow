import { screen } from '@testing-library/react';
import { vi } from 'vitest';
import { renderPage } from '../test/helpers';
import { FavoritesPage } from './FavoritesPage';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Answers GET /api/coach/saved with `status` and `body`. */
function mockSaved(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    url === '/api/coach/saved' ? json(status, body) : json(401, { error: { code: 'unauthorized' } })));
}

const saved = (id: number, name: string) => ({
  id, role: 'assistant', content: '', savedAt: '2026-12-09T20:00:00Z', createdAt: '',
  recipe: {
    name, mealType: 'lunch', minutes: 10, ingredients: [{ foodId: 1, name: 'Rolled Oats', grams: 80 }],
    steps: ['Cook it.'], total: { caloriesKcal: 311, proteinG: 13.5, carbsG: 53, fatG: 5.5 },
  },
});

describe('Favorites (US-16, issue #79)', () => {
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
});
