import { fireEvent, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { renderPage } from '../test/helpers';
import { OnboardingPage } from './OnboardingPage';

const session = { user: { id: 1, email: 'tester@example.com' }, needsOnboarding: true };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const button = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it('keeps answers across steps, validates each question and opens Today after a successful save', async () => {
  let saves = 0;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/auth/me') return json(session);
    if (url === '/api/profile' && init?.method === 'PUT') {
      saves++;
      return saves === 1 ? json({ error: { message: 'Please retry' } }, 503) : json({ profile: {} });
    }
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('fetch', fetchMock);
  renderPage('/onboarding', <OnboardingPage />);
  expect(await screen.findByRole('heading', { name: 'What is your gender?' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  button('Continue');
  expect(screen.getByRole('alert')).toHaveTextContent('Select a gender');
  fireEvent.click(screen.getByLabelText('Female'));
  button('Continue');
  change('Birthday', '2099-01-01');
  button('Continue');
  expect(screen.getByRole('alert')).toHaveTextContent('birth date');
  change('Birthday', '2003-06-14');
  button('Continue');
  fireEvent.keyDown(screen.getByRole('spinbutton'), { key: 'ArrowUp' });
  button('Continue');
  button('Back');
  expect(screen.getByRole('spinbutton')).toHaveAttribute('aria-valuenow', '181');
  button('Continue');
  change('Current weight (kg)', '600');
  change('Target weight (kg)', '75');
  button('Continue');
  expect(screen.getByRole('alert')).toHaveTextContent('between 30 and 300');
  change('Current weight (kg)', '72.5');
  expect(screen.getByText('Bulk')).toBeVisible();
  expect(screen.getByText(/0.25 kg\/week/)).toHaveTextContent('10 weeks');
  change('Target weight (kg)', '70');
  expect(screen.getByText('Cut')).toBeVisible();
  change('Current weight (kg)', '70');
  expect(screen.getByText('Maintain')).toBeVisible();
  button('Continue');
  fireEvent.click(screen.getByRole('radio', { name: /Moderately active/ }));
  button('Continue');
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuetext', 'Step 6 of 6');
  button('Create my plan');
  expect(screen.getByRole('alert')).toHaveTextContent('Select a diet preference');
  fireEvent.click(screen.getByRole('radio', { name: /Low-carb/ }));
  button('Back');
  expect(screen.getByRole('radio', { name: /Moderately active/ })).toBeChecked();
  button('Continue');
  expect(screen.getByRole('radio', { name: /Low-carb/ })).toBeChecked();
  button('Create my plan');
  expect(await screen.findByRole('alert')).toHaveTextContent('Please retry');
  button('Create my plan');
  expect(await screen.findByTestId('current-path')).toHaveTextContent(/^\/$/);
  const payload = JSON.parse(String(fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')?.[1]?.body));
  expect(payload).toEqual({ gender: 'female', birthDate: '2003-06-14', heightCm: 181, currentWeightKg: 70,
    targetWeightKg: 70, activityLevel: 'moderate', dietPreference: 'low-carb', timezone: expect.any(String) });
});

it.each([[401, '/login'], [200, '/']])('guards direct questionnaire access for session status %s', async (status, path) => {
  vi.stubGlobal('fetch', vi.fn(async () => json({ ...session, needsOnboarding: false }, Number(status))));
  renderPage('/onboarding', <OnboardingPage />);
  expect((await screen.findByTestId('current-path')).textContent).toBe(path);
});
