import { screen, within, waitFor } from '@testing-library/react';
import { mockFetch, renderAt } from './test/helpers';

describe('app routing and layout', () => {
  it('renders the home page inside the shared layout and shows API health', async () => {
    const fetchMock = mockFetch(200, {
      status: 'ok',
      service: 'dietnow-api',
      version: 'dev',
      time: '2026-01-01T00:00:00Z',
    });

    renderAt('/');

    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: /welcome to dietnow/i })).toBeInTheDocument();
    expect(await screen.findByText(/online \(dietnow-api dev\)/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/health', expect.anything());
  });

  it('shows the API error message when the health check fails', async () => {
    mockFetch(503, { error: { code: 'unavailable', message: 'service down' } });

    renderAt('/');

    expect(await screen.findByText(/unreachable \(service down\)/i)).toBeInTheDocument();
  });

  it.each([
    ['/tracker', /today/i, 'Stats'],
    ['/chat', /coach/i, 'Coach'],
    ['/add', /add food/i, 'Add food'],
    ['/favorites', /favorites/i, 'Favorites'],
    ['/profile', /profile/i, 'Settings'],
  ])('routes %s to its page and marks its tab current', async (path, heading, tab) => {
    mockFetch(404, { error: { code: 'not_found' } });
    if (path === '/profile') mockFetch(404, { error: { code: 'profile_not_found' } });
    renderAt(path);
    expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    const nav = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(nav.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['/tracker', '/chat', '/add', '/favorites', '/profile']);
    expect(nav.getByRole('link', { current: 'page' })).toHaveAccessibleName(tab);
    if (path === '/profile') await waitFor(() => expect(screen.getByRole('button', { name: 'Save profile' })).toBeInTheDocument());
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
