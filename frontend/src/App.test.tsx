import { screen, within, waitFor } from '@testing-library/react';
import { mockFetch, renderAt } from './test/helpers';

/**
 * A /api/daily-summary response: the mock's day (design/mockups section 3) with
 * 1,540 kcal consumed of a 2,450 budget and four logged meals.
 */
function summary(date: string) {
  return {
    date,
    accountCreatedOn: '2026-10-12',
    consumed: { caloriesKcal: 1540, proteinG: 96, carbsG: 130, fatG: 42 },
    targets: { caloriesKcal: 2450, proteinG: 175, carbsG: 250, fatG: 70 },
    remaining: { caloriesKcal: 910, proteinG: 79, carbsG: 120, fatG: 28 },
    meals: ['breakfast', 'lunch', 'dinner', 'snack'].map((mealType, index) => ({
      mealType,
      entries: [{ id: index + 1, foodName: `Food ${index + 1}`, portionGrams: 100, nutrition: { caloriesKcal: 385 } }],
      subtotal: { caloriesKcal: 385 },
    })),
  };
}

describe('app routing and layout', () => {
  it('lands the Stats tab on the Today screen, the app\'s daily dashboard', async () => {
    const fetchMock = mockFetch(200, summary('2026-11-16'));

    renderAt('/');

    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    // Wait for the loaded screen: the "Today" heading also exists in the loading state.
    expect(await screen.findByRole('region', { name: 'Calories' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(nav.getByRole('link', { current: 'page' })).toHaveAccessibleName('Stats');
    expect(fetchMock).toHaveBeenCalledWith('/api/daily-summary', expect.anything());
  });

  it('shows the daily-summary error inside the layout', async () => {
    mockFetch(500, { error: { code: 'internal', message: 'service down' } });

    renderAt('/');

    expect(await screen.findByRole('alert')).toHaveTextContent('service down');
  });

  it.each([
    ['/chat', /coach/i, 'Coach'],
    ['/add', /add food/i, 'Add food'],
    ['/favorites', /favorites/i, 'Favorites'],
    ['/profile', /settings/i, 'Settings'],
  ])('routes %s to its page and marks its tab current', async (path, heading, tab) => {
    mockFetch(404, { error: { code: 'not_found' } });
    if (path === '/profile') mockFetch(404, { error: { code: 'profile_not_found' } });
    renderAt(path);
    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(nav.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['/', '/chat', '/add', '/favorites', '/profile']);
    expect(nav.getByRole('link', { current: 'page' })).toHaveAccessibleName(tab);
    if (path === '/profile') await waitFor(() => expect(screen.getByRole('button', { name: 'Save profile' })).toBeInTheDocument());
  });

  it('keeps the daily tracker reachable for meal editing', async () => {
    mockFetch(200, summary('2026-11-16'));

    renderAt('/tracker');

    expect(await screen.findByRole('heading', { level: 1, name: 'Daily Tracker' })).toBeInTheDocument();
  });

  it.each([
    ['/login', 'Log in', 'Register', '/register'],
    ['/register', 'Register', 'Log in', '/login'],
  ])('shows the standalone auth screen at %s', async (path, active, other, destination) => {
    mockFetch(401, {});
    renderAt(path);
    expect(await screen.findByRole('heading', { name: 'DietNow' })).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
    const modes = within(screen.getByRole('navigation', { name: 'Account access' }));
    expect(modes.getByRole('link', { name: active })).toHaveAttribute('aria-current', 'page');
    expect(modes.getByRole('link', { name: other })).toHaveAttribute('href', destination);
  });

  it('links to the login and registration pages from Settings (US-19)', async () => {
    mockFetch(401, {});
    renderAt('/profile');
    const nav = within(await screen.findByRole('region', { name: 'Account' }));

    expect(await nav.findByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    expect(nav.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/register');
  });

  it('renders a not-found page for unknown routes', async () => {
    mockFetch(401, {});
    renderAt('/nope');
    expect(screen.getByRole('heading', { level: 1, name: /page not found/i })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeVisible();
  });
});
