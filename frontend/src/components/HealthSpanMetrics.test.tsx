import { fireEvent, screen, within } from '@testing-library/react';
import { renderPage } from '../test/helpers';
import { balancedDay, refinedCarbsDay } from '../test/healthspanFixtures';
import { mockHealthspanFetch } from '../test/healthspanFetch';
import { HealthSpanMetrics } from './HealthSpanMetrics';

const bar = (name: string) => screen.getByRole('meter', { name });

describe('health span metrics on Today', () => {
  beforeEach(() => {
    localStorage.clear();
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });

  it('shows the default bars under target in warning color on a refined-carbs day', async () => {
    const fetchMock = mockHealthspanFetch(refinedCarbsDay());
    renderPage('/', <HealthSpanMetrics day="2026-11-16" />);

    await screen.findByRole('meter', { name: 'Fiber' });
    expect(fetchMock).toHaveBeenCalledWith('/api/healthspan?date=2026-11-16', expect.anything());
    expect(screen.getAllByRole('meter').map((m) => m.getAttribute('aria-label'))).toEqual(['Fiber', 'Omega-3', 'Vitamin D', 'Magnesium']);
    for (const name of ['Fiber', 'Omega-3', 'Vitamin D', 'Magnesium']) {
      expect(bar(name).querySelector('i')).toHaveClass('warn');
    }
    expect(screen.getByText('5.2 / 30 g')).toBeInTheDocument();
    expect(screen.getByText('145 / 400 mg')).toBeInTheDocument();
    expect(bar('Fiber')).toHaveAttribute('aria-valuenow', '17');
  });

  it('fills the bars on a balanced day', async () => {
    mockHealthspanFetch(balancedDay());
    renderPage('/', <HealthSpanMetrics day="2026-11-16" />);

    await screen.findByRole('meter', { name: 'Omega-3' });
    expect(bar('Omega-3')).toHaveAttribute('aria-valuenow', '100');
    expect(bar('Vitamin D')).toHaveAttribute('aria-valuenow', '100');
    for (const name of ['Fiber', 'Omega-3', 'Vitamin D']) {
      expect(bar(name).querySelector('i')).not.toHaveClass('warn');
    }
    expect(screen.getByText('1,310 / 600 IU')).toBeInTheDocument();
  });

  it('reveals the research and food suggestions when a metric is tapped', async () => {
    mockHealthspanFetch(refinedCarbsDay());
    renderPage('/', <HealthSpanMetrics day="2026-11-16" />);

    const card = (await screen.findByRole('meter', { name: 'Magnesium' })).closest('button')!;
    fireEvent.click(card);
    expect(card).toHaveAttribute('aria-expanded', 'true');
    expect(within(card).getByText('Magnesium research note.')).toBeInTheDocument();
    expect(within(card).getByText('Boost it with: pumpkin seeds, almonds')).toBeInTheDocument();
  });

  it('suggests weekly gaps in dashboard customization and adds them to Today', async () => {
    mockHealthspanFetch(balancedDay());
    renderPage('/', <HealthSpanMetrics day="2026-11-16" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit dashboard' }));
    const suggested = within(screen.getByRole('group', { name: 'Suggested for you' }));
    expect(suggested.getByText('Potassium')).toBeInTheDocument();
    expect(suggested.getByText('Low in your diet this week')).toBeInTheDocument();
    expect(suggested.getByText('Sodium')).toBeInTheDocument();
    expect(suggested.getByText('High in your diet this week')).toBeInTheDocument();
    expect(suggested.queryByText('Fiber')).not.toBeInTheDocument();

    fireEvent.click(suggested.getByRole('button', { name: 'Add Potassium' }));
    const onDashboard = within(screen.getByRole('group', { name: 'On your dashboard' }));
    expect(onDashboard.getByRole('switch', { name: 'Show Potassium' })).toBeChecked();
    fireEvent.click(onDashboard.getByRole('switch', { name: 'Show Fiber' }));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(screen.getByRole('meter', { name: 'Potassium' })).toBeInTheDocument();
    expect(screen.queryByRole('meter', { name: 'Fiber' })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('dietnow.dashboard.metrics.guest')!)).toEqual(['omega3', 'vitaminD', 'magnesium', 'potassium']);
  });

  it('keeps the saved dashboard choice on the next visit', async () => {
    localStorage.setItem('dietnow.dashboard.metrics.guest', JSON.stringify(['sodium']));
    mockHealthspanFetch(refinedCarbsDay());
    renderPage('/', <HealthSpanMetrics day="2026-11-16" />);

    await screen.findByRole('meter', { name: 'Sodium' });
    expect(screen.getAllByRole('meter')).toHaveLength(1);
  });
});
