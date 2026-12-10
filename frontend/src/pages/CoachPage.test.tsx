import { fireEvent, screen, within } from '@testing-library/react';
import { renderPage } from '../test/helpers';
import { balancedDay, healthspanReport, refinedCarbsDay } from '../test/healthspanFixtures';
import { mockHealthspanFetch } from '../test/healthspanFetch';
import { CoachPage } from './CoachPage';

const ask = () => fireEvent.click(screen.getByRole('button', { name: '📊 What am I missing?' }));

describe('coach gap analysis prompt', () => {
  it('names the missing compounds on a refined-carbs day', async () => {
    const fetchMock = mockHealthspanFetch(refinedCarbsDay());
    renderPage('/chat', <CoachPage />);

    ask();
    const missing = within(await screen.findByRole('list', { name: 'Missing nutrients' }));
    expect(fetchMock).toHaveBeenCalledWith('/api/healthspan', expect.anything());
    expect(screen.getByText('What am I missing?')).toBeInTheDocument();
    for (const name of ['Fiber', 'Omega-3', 'Vitamin D', 'Magnesium']) {
      expect(missing.getByText(name)).toBeInTheDocument();
    }
    expect(screen.getByText(/Health-span compliance today/)).toHaveTextContent('(low)');
    expect(missing.getByText('Try: lentils, oats')).toBeInTheDocument();
  });

  it('confirms high compliance on a balanced day', async () => {
    mockHealthspanFetch(balancedDay());
    renderPage('/chat', <CoachPage />);

    ask();
    const summary = await screen.findByText(/Health-span compliance today/);
    expect(summary).toHaveTextContent('/100 (high)');
    expect(screen.getByText(/Almost there: Fiber \(73%\)/)).toBeInTheDocument();
  });

  it('asks the user to log food first on an empty day', async () => {
    mockHealthspanFetch(healthspanReport({}));
    renderPage('/chat', <CoachPage />);

    ask();
    expect(await screen.findByText(/haven't logged any food today/)).toBeInTheDocument();
  });

  it('warns when a limit nutrient is over', async () => {
    mockHealthspanFetch(healthspanReport({ fiber: 30, omega3: 2, vitaminD: 700, magnesium: 400, potassium: 3400, sodium: 3100 }));
    renderPage('/chat', <CoachPage />);

    ask();
    expect(await screen.findByText(/Sodium is over the daily limit/)).toBeInTheDocument();
    expect(screen.getByText(/Great job/)).toBeInTheDocument();
  });
});
