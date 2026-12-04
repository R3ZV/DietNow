import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { WeightProgress } from './WeightProgress';
import type { WeighIn } from '../api/tracker';

const entries = [
  { loggedOn: '2026-10-19', weightKg: 72.5 },
  { loggedOn: '2026-11-15', weightKg: 73.4 },
  { loggedOn: '2026-11-16', weightKg: 74 },
];
function show(day: string, logs: WeighIn[], startingWeightKg = 72.5, accountCreatedOn = '2026-01-01') {
  const fetch = vi.fn(async (url: string) => Response.json(url.startsWith('/api/weights?')
    ? { entries: logs } : { profile: { startingWeightKg, targetWeightKg: 75 } }));
  vi.stubGlobal('fetch', fetch);
  render(<WeightProgress today="2026-11-16" day={day} accountCreatedOn={accountCreatedOn} />);
  return fetch;
}

it('plots the selected past day and calculates progress without counting later weigh-ins', async () => {
  const fetch = show('2026-11-15', entries);
  expect(await screen.findByRole('slider')).toHaveAttribute('aria-valuetext', '2026-11-15: 73.4 kg');
  expect(screen.getByText('Baseline 72.5 kg')).toBeVisible();
  expect(screen.getByText('73.4 kg')).toBeVisible();
  expect(fetch).toHaveBeenCalledWith('/api/weights?from=2026-10-18&to=2026-11-16', expect.anything());
});

it('shows tenth-kilogram ticks for small changes and labels the exact highlighted weight', async () => {
  show('2026-11-16', [
    { loggedOn: '2026-11-15', weightKg: 75.2 },
    { loggedOn: '2026-11-16', weightKg: 75.6 },
  ], 75.2);
  expect(await screen.findByText('75.3')).toBeVisible();
  expect(screen.getByText('75.6')).toBeVisible();
  expect(screen.getByText('75.4 kg')).toBeVisible();
});

it('highlights the latest available point on Today even before logging today', async () => {
  show('2026-11-16', entries.slice(0, 2));
  expect(await screen.findByRole('slider')).toHaveAttribute('aria-valuenow', '28');
});

it.each([0, 1])('shows the graph and baseline even with %i points', async count => {
  show('2026-11-16', entries.slice(0, count));
  expect(await screen.findByRole('slider')).toBeVisible();
  const line = screen.getByText('Baseline 72.5 kg').parentElement!.querySelector('line')!;
  expect(line).toHaveAttribute('y1', line.getAttribute('y2'));
  expect(line.getAttribute('x1')).not.toBe(line.getAttribute('x2'));
  expect(screen.getByRole('slider').querySelectorAll('circle')).toHaveLength(count);
});

it('inspects exact dates and navigates to an earlier window and back', async () => {
  show('2026-11-16', entries);
  fireEvent.keyDown(await screen.findByRole('slider'), { key: 'ArrowLeft' });
  expect(screen.getByText('Sun, Nov 15')).toBeVisible();
  expect(screen.getByText('73.4 kg')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Previous 30 days/ }));
  expect(await screen.findByText('—')).toBeVisible();
  expect(screen.getByText('2026-10-17')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Next 30 days/ }));
  expect(await screen.findByText('73.7 kg')).toBeVisible();
  expect(screen.getByRole('button', { name: /Next 30 days/ })).toBeDisabled();
});

it('inspects dates directly on the scaled plot and clamps drags outside its bounds', async () => {
  show('2026-11-16', entries);
  const chart = await screen.findByRole('slider');
  vi.spyOn(chart, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 640, 280));
  fireEvent(chart, new MouseEvent('pointerdown', { bubbles: true, clientX: 188, button: 0 }));
  expect(chart).toHaveAttribute('aria-valuetext', '2026-10-19: 72.5 kg');
  fireEvent(chart, new MouseEvent('pointermove', { bubbles: true, clientX: 800, buttons: 1 }));
  expect(chart).toHaveAttribute('aria-valuetext', '2026-11-16: 74.0 kg');
  expect(screen.getByText('Mon, Nov 16')).toBeVisible();
  expect(screen.getByText('74.0 kg')).toBeVisible();
  fireEvent.pointerLeave(chart);
  expect(screen.getByText('7-day average')).toBeVisible();
  expect(screen.getByText('73.7 kg')).toBeVisible();
});

it('stops at signup in a partial oldest window, including keyboard inspection and requests', async () => {
  const fetch = show('2026-11-16', entries, 72.5, '2026-10-12');
  fireEvent.click(screen.getByRole('button', { name: /Previous 30 days/ }));
  const chart = await screen.findByRole('slider');
  expect(screen.getByRole('button', { name: /Previous 30 days/ })).toBeDisabled();
  expect(fetch).toHaveBeenCalledWith('/api/weights?from=2026-10-12&to=2026-10-17', expect.anything());
  fireEvent.keyDown(chart, { key: 'Home' });
  fireEvent.keyDown(chart, { key: 'ArrowLeft' });
  expect(chart).toHaveAttribute('aria-valuetext', '2026-10-12: No weigh-in');
});

it('uses the signup baseline without needing a profile or weigh-ins', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/api/profile'
    ? Response.json({ error: { code: 'profile_not_found' } }, { status: 404 })
    : Response.json({ entries: [], signupWeightKg: 75.6 })));
  render(<WeightProgress today="2026-11-16" day="2026-11-16" accountCreatedOn="2026-11-16" />);
  expect(await screen.findByText('Baseline 75.6 kg')).toBeVisible();
  expect(screen.getByRole('slider')).toHaveAttribute('aria-valuemax', '0');
  expect(screen.getByRole('button', { name: /Previous 30 days/ })).toBeDisabled();
});
