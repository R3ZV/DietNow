import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { renderPage } from '../test/helpers';
import { SettingsPage } from './SettingsPage';

// The mock's account (design/mockups section 5): bulking 73.4 -> 75 kg.
const bulking = {
  gender: 'male', birthDate: '2003-06-14', heightCm: 180, currentWeightKg: 73.4, activityLevel: 'moderate',
  goal: 'bulk', targetWeightKg: 75, timeframeWeeks: 7, weeklyRateKg: 0.25, timezone: 'Europe/Bucharest',
  tdee: 2300, dailyAdjustmentKcal: 200, targetCalories: 2500,
};
const maintaining = { ...bulking, currentWeightKg: 75, goal: 'maintain', timeframeWeeks: 0, weeklyRateKg: 0, tdee: 2330, dailyAdjustmentKcal: 0, targetCalories: 2330 };
const session = { user: { id: 1, email: 'dimitris@example.com', displayName: '' }, expiresAt: '2099-01-01T00:00:00Z' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function mockApi(profile: unknown = bulking, saved: unknown = maintaining) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/auth/me') return json(session);
    if (url === '/api/auth/logout') return new Response(null, { status: 204 });
    if (url === '/api/profile' && init?.method === 'PUT') return json({ profile: saved, warnings: [] });
    if (url === '/api/profile') return profile ? json({ profile }) : json({ error: { code: 'profile_not_found' } }, 404);
    return json({ error: { code: 'not_found' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
const putBody = (fetchMock: ReturnType<typeof mockApi>) => {
  const call = fetchMock.mock.calls.find(([url, init]) => url === '/api/profile' && init?.method === 'PUT');
  return call && JSON.parse(String(call[1]!.body));
};
const render = () => renderPage('/profile', <SettingsPage />);

it('shows the account email, the profile and the plan as in the mock', async () => {
  mockApi();
  render();
  expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
  expect(await screen.findByLabelText('Weight (kg)')).toHaveValue(73.4);
  expect(await screen.findByText('dimitris@example.com')).toBeInTheDocument();

  const profile = within(screen.getByRole('group', { name: 'Profile' }));
  expect(profile.getByLabelText('Gender')).toHaveValue('male');
  expect(profile.getByLabelText('Birthday')).toHaveValue('2003-06-14');
  expect(profile.getByLabelText('Height (cm)')).toHaveValue(180);
  expect(profile.getByLabelText('Activity level')).toHaveValue('moderate');

  const plan = within(screen.getByRole('group', { name: 'Goal & plan' }));
  expect(plan.getByTestId('deduced-goal')).toHaveTextContent('Bulk');
  expect(plan.getByLabelText('Target weight (kg)')).toHaveValue(75);
  expect(plan.getByTestId('timeframe')).toHaveTextContent('7');
  expect(plan.queryByRole('spinbutton', { name: /Timeframe/ })).not.toBeInTheDocument();
  expect(plan.getByTestId('weekly-rate')).toHaveTextContent('+0.25 kg/week');
  expect(plan.getByTestId('daily-budget')).toHaveTextContent('2,500 kcal');

  expect(screen.getByText('Changing profile values recalculates your plan.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Log out' })).toHaveClass('btn-danger');
});

it('Scenario 1: reaching the 75 kg target flips the goal to Maintain and recalculates the budget', async () => {
  const fetchMock = mockApi();
  render();
  fireEvent.change(await screen.findByLabelText('Weight (kg)'), { target: { value: '75' } });

  expect(screen.getByTestId('deduced-goal')).toHaveTextContent('Maintain');
  expect(screen.queryByTestId('timeframe')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

  expect(await screen.findByRole('status')).toHaveTextContent('Plan recalculated. Daily budget: 2,500 → 2,330 kcal.');
  expect(screen.getByTestId('daily-budget')).toHaveTextContent('2,330 kcal');
  expect(screen.getByTestId('weekly-rate')).toHaveTextContent('0 kg/week');
  const body = putBody(fetchMock);
  expect(body).toMatchObject({ currentWeightKg: 75, targetWeightKg: 75, timezone: 'Europe/Bucharest' });
  expect(body).not.toHaveProperty('goal');
  expect(body).not.toHaveProperty('timeframeWeeks');
});

it('Scenario 2: the goal is read-only and follows the target weight', async () => {
  mockApi();
  render();
  await screen.findByLabelText('Weight (kg)');
  expect(screen.queryByRole('combobox', { name: 'Goal' })).not.toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Goal' })).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Target weight (kg)'), { target: { value: '70' } });
  expect(screen.getByTestId('deduced-goal')).toHaveTextContent('Cut');
  expect(screen.getByTestId('weekly-rate')).toHaveTextContent('-0.5 kg/week');
});

it('Scenario 3: logging out ends the session and shows the login screen', async () => {
  const fetchMock = mockApi();
  render();
  fireEvent.click(await screen.findByRole('button', { name: 'Log out' }));
  expect(await screen.findByTestId('current-path')).toHaveTextContent('/login');
  expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({ method: 'POST' }));
});

it('keeps Save disabled until something changes', async () => {
  mockApi();
  render();
  await screen.findByLabelText('Weight (kg)');
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Height (cm)'), { target: { value: '181' } });
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();
});

it('rejects an unrealistic weight without saving', async () => {
  const fetchMock = mockApi();
  render();
  fireEvent.change(await screen.findByLabelText('Weight (kg)'), { target: { value: '600' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(screen.getByText(/weight between 30 and 300/)).toBeInTheDocument();
  expect(screen.getByLabelText('Weight (kg)')).toHaveAttribute('aria-invalid', 'true');
  expect(putBody(fetchMock)).toBeUndefined();
});

it('saves a new bulk target with a derived timeframe', async () => {
  const fetchMock = mockApi(maintaining, { ...bulking, currentWeightKg: 75, targetWeightKg: 80, timeframeWeeks: 20 });
  render();
  await screen.findByLabelText('Weight (kg)');
  expect(screen.getByTestId('deduced-goal')).toHaveTextContent('Maintain');
  fireEvent.change(screen.getByLabelText('Target weight (kg)'), { target: { value: '80' } });
  expect(screen.getByTestId('deduced-goal')).toHaveTextContent('Bulk');
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await screen.findByRole('status');
  expect(screen.getByTestId('timeframe')).toHaveTextContent('20');
  const body = putBody(fetchMock);
  expect(body).toMatchObject({ currentWeightKg: 75, targetWeightKg: 80 });
  expect(body).not.toHaveProperty('timeframeWeeks');
});

it('shows the onboarding intake when the user has no profile yet', async () => {
  mockApi(null);
  render();
  expect(await screen.findByRole('button', { name: 'Save profile' })).toBeInTheDocument();
});

it('shows server field errors next to the field', async () => {
  mockApi();
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === '/api/auth/me') return json(session);
    if (init?.method === 'PUT') return json({ error: { code: 'validation_failed', message: 'some fields are invalid', fields: { heightCm: 'Height rejected by server' } } }, 400);
    return json({ profile: bulking });
  });
  render();
  fireEvent.change(await screen.findByLabelText('Height (cm)'), { target: { value: '181' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByText('Height rejected by server')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByLabelText('Height (cm)')).toHaveValue(181));
});
