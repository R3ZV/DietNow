import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { WeightProgress } from './WeightProgress';
import { fourWeekTrend, progressToTarget } from './weightTrend';
import type { WeighIn } from '../api/tracker';

const entries = [
  { loggedOn: '2026-10-19', weightKg: 72.5 },
  { loggedOn: '2026-11-15', weightKg: 73.4 },
  { loggedOn: '2026-11-16', weightKg: 74 },
];
function show(day: string, logs: WeighIn[], startingWeightKg = 72.5, accountCreatedOn = '2026-01-01', goal = 'bulk') {
  const fetch = vi.fn(async (url: string) => Response.json(url.startsWith('/api/weights?')
    ? { entries: logs } : { profile: { startingWeightKg, goal, targetWeightKg: 75 } }));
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

describe('US-13 weight chart', () => {
  it('Scenario 1: renders Y-axis labels, gridlines and the dashed baseline at the onboarding weight', async () => {
    show('2026-11-16', entries);
    const chart = await screen.findByRole('slider');
    const labels = [...chart.querySelectorAll('text')].map(t => t.textContent);
    expect(labels).toEqual(expect.arrayContaining(['72.5', '73.0', '73.5', '74.0']));
    expect(chart.querySelectorAll('line[stroke="var(--border)"]').length).toBeGreaterThan(3);
    const baseline = screen.getByText('Baseline 72.5 kg').parentElement!.querySelector('line')!;
    expect(baseline).toHaveAttribute('stroke-dasharray');
    expect(baseline).toHaveAttribute('y1', baseline.getAttribute('y2'));
  });

  it('shows the 4-week change, weekly rate and target', async () => {
    show('2026-11-16', entries);
    expect(await screen.findByTestId('stat-change')).toHaveTextContent('+1.5 kg');
    expect(screen.getByTestId('stat-rate')).toHaveTextContent('+0.38');
    expect(screen.getByTestId('stat-target')).toHaveTextContent('75 kg');
  });

  it("Scenario 2: a past day's point is highlighted instead of today's", async () => {
    show('2026-11-15', entries);
    const chart = await screen.findByRole('slider');
    const radii = [...chart.querySelectorAll('circle')].map(c => c.getAttribute('r'));
    expect(radii).toEqual(['2.5', '5', '2.5']); // 19 Oct, 15 Nov (viewed), 16 Nov (today)
  });

  it('Scenario 3: baseline 72.5, target 75, current 73.4 shows 36% to target', async () => {
    show('2026-11-15', entries);
    expect(await screen.findByTestId('goal-progress')).toHaveTextContent('36% to target');
    expect(screen.getByRole('progressbar', { name: 'Progress to target weight' })).toHaveAttribute('value', '36');
  });

  it('shows no goal progress for a maintenance goal', async () => {
    show('2026-11-16', entries, 72.5, '2026-01-01', 'maintain');
    expect(await screen.findByTestId('stat-target')).toHaveTextContent('Maintain');
    expect(screen.queryByTestId('goal-progress')).not.toBeInTheDocument();
  });

  it.each([
    [0, 'Log your first weigh-in to start your chart'],
    [1, 'Log one more weigh-in to see your trend'],
  ])('Scenario 4: with %i weigh-ins an empty state prompts the first log', async (count, prompt) => {
    show('2026-11-16', count ? entries.slice(-1) : []);
    expect(await screen.findByTestId('weight-empty')).toHaveTextContent(prompt);
    expect(screen.getByText('Baseline 72.5 kg')).toBeVisible();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.queryByTestId('stat-change')).not.toBeInTheDocument();
  });

  it('calculates progress and trends', () => {
    expect(progressToTarget(72.5, 75, 73.4)).toBe(36);
    expect(progressToTarget(72.5, 75, 71)).toBe(0);
    expect(progressToTarget(72.5, 75, 76)).toBe(100);
    expect(progressToTarget(80, 70, 77.5)).toBe(25);
    // Only the 4 weeks up to the viewed day count.
    expect(fourWeekTrend(entries, '2026-11-15')).toEqual({ change: 73.4 - 72.5, perWeek: (73.4 - 72.5) / 27 * 7 });
    expect(fourWeekTrend(entries, '2026-10-19')).toBeUndefined();
  });
});

it('inspects exact dates and navigates to an earlier window and back', async () => {
  show('2026-11-16', entries);
  fireEvent.keyDown(await screen.findByRole('slider'), { key: 'ArrowLeft' });
  expect(screen.getByText('Sun, Nov 15')).toBeVisible();
  expect(screen.getByText('73.4 kg')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Previous 30 days/ }));
  expect(await screen.findByText('Fewer than 2 weigh-ins in this period')).toBeVisible();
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
  const early = [{ loggedOn: '2026-10-13', weightKg: 72.4 }, { loggedOn: '2026-10-15', weightKg: 72.6 }];
  const fetch = show('2026-11-16', [...early, ...entries], 72.5, '2026-10-12');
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
  expect(screen.getByTestId('weight-empty')).toHaveTextContent('Log your first weigh-in');
  expect(screen.getByRole('button', { name: /Previous 30 days/ })).toBeDisabled();
});
