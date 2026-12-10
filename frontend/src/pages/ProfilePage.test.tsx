import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { ProfilePage } from './ProfilePage';

const profile = { gender: 'male', birthDate: '2000-01-01', heightCm: 180, currentWeightKg: 72.5, activityLevel: 'moderate', timezone: 'Europe/Bucharest', goal: 'maintain', targetWeightKg: 72.5, timeframeWeeks: 0, weeklyRateKg: 0 };
const response = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
function mockNew() {
  const fetch = vi.fn().mockResolvedValueOnce(response(404, { error: { code: 'profile_not_found' } }));
  vi.stubGlobal('fetch', fetch);
  render(<ProfilePage />);
  return fetch;
}
async function fill() {
  await screen.findByLabelText('Gender');
  for (const [label, value] of [['Gender', 'male'], ['Date of birth', '2000-01-01'], ['Height (cm)', '180'], ['Current weight (kg)', '72.5'], ['Activity level', 'moderate']]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
}
it('saves validated intake with numeric units and maintenance targets', async () => {
  const fetch = mockNew();
  fetch.mockResolvedValueOnce(response(200, { profile }));
  await fill();
  fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  expect(await screen.findByText(/Profile saved/)).toBeInTheDocument();
  expect(fetch.mock.calls[1][0]).toBe('/api/profile');
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ heightCm: 180, currentWeightKg: 72.5, goal: 'maintain', birthDate: '2000-01-01' });
});
it.each(['-10', '600'])('rejects invalid weight %s without saving', async weight => {
  const fetch = mockNew(); await fill();
  fireEvent.change(screen.getByLabelText('Current weight (kg)'), { target: { value: weight } });
  fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  expect(screen.getByText(/weight between 30 and 300/)).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('rejects missing required fields', async () => {
  const fetch = mockNew();
  fireEvent.click(await screen.findByRole('button', { name: 'Save profile' }));
  expect(screen.getByLabelText('Gender')).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByLabelText('Date of birth')).toHaveAttribute('aria-invalid', 'true');
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('loads a persisted profile and preserves its goal when saving', async () => {
  const existing = { ...profile, goal: 'bulk', targetWeightKg: 80, timeframeWeeks: 30, weeklyRateKg: 0.25 };
  const fetch = vi.fn().mockImplementation(() => Promise.resolve(response(200, { profile: existing })));
  vi.stubGlobal('fetch', fetch); render(<ProfilePage />);
  expect(await screen.findByLabelText('Height (cm)')).toHaveValue(180);
  fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  await screen.findByText(/Profile saved/);
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ goal: 'bulk', targetWeightKg: 80 });
});
it('shows server field errors and retains input for correction', async () => {
  const fetch = mockNew();
  fetch.mockResolvedValueOnce(response(400, { error: { code: 'validation_failed', message: 'Invalid fields', fields: { heightCm: 'Height rejected by server' } } }));
  await fill(); fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
  expect(await screen.findByText('Height rejected by server')).toBeInTheDocument();
  expect(screen.getByLabelText('Height (cm)')).toHaveValue(180);
});
it('requires a session and allows retry after signing in', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(response(401, { error: { code: 'unauthenticated' } })).mockResolvedValueOnce(response(200, { profile }));
  vi.stubGlobal('fetch', fetch); render(<ProfilePage />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Please sign in');
  expect(screen.queryByRole('button', { name: 'Save profile' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByLabelText('Height (cm)')).toHaveValue(180));
});
describe('US-02 bulk goal and target weight', () => {
  async function chooseBulk(current: string, target: string) {
    await fill();
    fireEvent.change(screen.getByLabelText('Current weight (kg)'), { target: { value: current } });
    fireEvent.change(screen.getByLabelText('Goal'), { target: { value: 'bulk' } });
    fireEvent.change(screen.getByLabelText('Target weight (kg)'), { target: { value: target } });
  }
  it('hides the target weight for a maintenance goal', async () => {
    mockNew(); await fill();
    expect(screen.queryByLabelText('Target weight (kg)')).not.toBeInTheDocument();
  });
  it('Scenario 1: confirms a 70 → 75 kg bulk and shows the +5 kg differential', async () => {
    const fetch = mockNew();
    fetch.mockResolvedValueOnce(response(200, { profile: { ...profile, currentWeightKg: 70, goal: 'bulk', targetWeightKg: 75, timeframeWeeks: 20, weeklyRateKg: 0.25 }, warnings: [] }));
    await chooseBulk('70', '75');
    expect(screen.getByTestId('weight-differential')).toHaveTextContent('Net weight change: +5 kg');
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText('Goal confirmed: Bulk to 75 kg (+5 kg) at +0.25 kg/week, ~20 weeks to target.')).toBeInTheDocument();
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ goal: 'bulk', currentWeightKg: 70, targetWeightKg: 75 });
  });
  it.each(['65', '70'])('Scenario 2: rejects a bulk target of %s kg at 70 kg without saving', async target => {
    const fetch = mockNew();
    await chooseBulk('70', target);
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(screen.getByRole('alert')).toHaveTextContent('For a bulk goal, your target weight must be greater than your current weight.');
    expect(screen.getByLabelText('Target weight (kg)')).toHaveAttribute('aria-invalid', 'true');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('US-03 rate and timeframe derived from the weight delta', () => {
  async function choose(goal: string, current: string, target: string) {
    await fill();
    fireEvent.change(screen.getByLabelText('Current weight (kg)'), { target: { value: current } });
    fireEvent.change(screen.getByLabelText('Goal'), { target: { value: goal } });
    fireEvent.change(screen.getByLabelText('Target weight (kg)'), { target: { value: target } });
  }
  it('has no timeframe input and sends no timeframe', async () => {
    const fetch = mockNew();
    fetch.mockResolvedValueOnce(response(200, { profile: { ...profile, goal: 'bulk', targetWeightKg: 75, timeframeWeeks: 10, weeklyRateKg: 0.25 }, warnings: [] }));
    await choose('bulk', '72.5', '75');
    expect(screen.queryByLabelText(/Timeframe/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await screen.findByText(/Profile saved/);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).not.toHaveProperty('timeframeWeeks');
  });
  it.each([['bulk', '72.5', '75', '+0.25 kg/week'], ['cut', '80', '75', '-0.5 kg/week']])(
    'Scenario 1: a %s goal uses the fixed healthy rate', async (goal, current, target, rate) => {
      mockNew();
      await choose(goal, current, target);
      expect(screen.getByTestId('weekly-rate')).toHaveTextContent(rate);
      expect(screen.getByTestId('goal-plan')).toHaveTextContent('0.25–0.5 kg/week');
    });
  it('Scenario 2: 72.5 → 75 kg (+2.5 kg) shows ~10 weeks to target', async () => {
    mockNew();
    await choose('bulk', '72.5', '75');
    expect(screen.getByTestId('weight-differential')).toHaveTextContent('Net weight change: +2.5 kg');
    expect(screen.getByTestId('timeframe')).toHaveTextContent('~10 weeks');
  });
  it('rounds a partial week up', async () => {
    mockNew();
    await choose('bulk', '70.1', '72.3'); // 2.2 kg / 0.25 = 8.8 weeks
    expect(screen.getByTestId('timeframe')).toHaveTextContent('~9 weeks');
  });
  it('Scenario 3: changing the target in Settings recomputes the timeframe and saves the new plan', async () => {
    const existing = { ...profile, goal: 'bulk', targetWeightKg: 75, timeframeWeeks: 10, weeklyRateKg: 0.25 };
    const fetch = vi.fn().mockResolvedValueOnce(response(200, { profile: existing }))
      .mockResolvedValueOnce(response(200, { profile: { ...existing, targetWeightKg: 77.5, timeframeWeeks: 20 }, warnings: [] }));
    vi.stubGlobal('fetch', fetch); render(<ProfilePage />);
    expect(await screen.findByTestId('timeframe')).toHaveTextContent('~10 weeks');
    fireEvent.change(screen.getByLabelText('Target weight (kg)'), { target: { value: '77.5' } });
    expect(screen.getByTestId('timeframe')).toHaveTextContent('~20 weeks');
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByText(/at \+0\.25 kg\/week, ~20 weeks to target/)).toBeInTheDocument();
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ goal: 'bulk', targetWeightKg: 77.5 });
  });
  it('shows no pace card when the target points the wrong way', async () => {
    mockNew();
    await choose('bulk', '70', '65');
    expect(screen.queryByTestId('goal-plan')).not.toBeInTheDocument();
  });
});
