import { fireEvent, screen, within } from '@testing-library/react';
import { mockFetch, renderPage } from '../test/helpers';
import type { MealType } from '../api/tracker';
import { TodayPage } from './TodayPage';

const meal = (mealType: MealType, foodName: string, caloriesKcal: number, proteinG: number, carbsG: number, fatG: number, id: number) => ({
  mealType,
  entries: [{ id, foodName, portionGrams: 100, nutrition: { caloriesKcal, proteinG, carbsG, fatG } }],
  subtotal: { caloriesKcal },
});

/**
 * The mock's day (design/mockups section 3): 1,540 kcal over a 2,450 budget with 910
 * remaining, where the four meals sum to the hero total (412 + 640 + 340 + 148).
 */
function summary(date: string) {
  return {
    date, accountCreatedOn: '2026-10-12', weightKg: 73.4,
    consumed: { caloriesKcal: 1540, proteinG: 96, carbsG: 130, fatG: 42 },
    targets: { caloriesKcal: 2450, proteinG: 175, carbsG: 250, fatG: 70 },
    remaining: { caloriesKcal: 910, proteinG: 79, carbsG: 120, fatG: 28 },
    meals: [
      meal('breakfast', 'Oats, berries & whey', 412, 20, 40, 8, 1),
      meal('lunch', 'Chicken rice bowl', 640, 45, 50, 15, 2),
      meal('dinner', 'Salmon & potatoes', 340, 25, 25, 12, 3),
      meal('snack', 'Greek yogurt', 148, 6, 15, 7, 4),
    ],
  };
}

describe('today screen (issue #58)', () => {
  it('renders the hero, dials and meal list with internally consistent numbers', async () => {
    mockFetch(200, summary('2026-11-16'));
    renderPage('/', <TodayPage />);

    const hero = await screen.findByRole('region', { name: 'Calories' });
    expect(within(hero).getByText('1,540')).toBeInTheDocument();
    expect(within(hero).getByText('/ 2,450')).toBeInTheDocument();
    expect(within(hero).getByText('910 remaining')).toBeInTheDocument();

    const dials = screen.getByRole('group', { name: 'Macros' });
    expect(within(dials).getByText('55%')).toBeInTheDocument(); // 96 / 175 g protein
    expect(within(dials).getByText('60%')).toBeInTheDocument(); // 42 / 70 g fat
    expect(within(dials).getByText('52%')).toBeInTheDocument(); // 130 / 250 g carbs
    expect(within(dials).getByText('96 / 175 g')).toBeInTheDocument();

    const meals = screen.getByRole('region', { name: 'Meals' });
    for (const [name, food, subtotal] of [
      ['Breakfast', 'Oats, berries & whey', '412'],
      ['Lunch', 'Chicken rice bowl', '640'],
      ['Dinner', 'Salmon & potatoes', '340'],
      ['Snacks', 'Greek yogurt', '148'],
    ] as const) {
      const row = within(meals).getByText(name).closest('.meal-row')!;
      expect(within(row as HTMLElement).getByText(food)).toBeInTheDocument();
      expect(within(row as HTMLElement).getByText(subtotal)).toBeInTheDocument();
    }

    const foods = screen.getByRole('region', { name: 'Foods added' });
    expect(within(foods).getAllByText('4')).toHaveLength(2); // 4 foods and 4 meals
  });

  it('styles the over-budget state per the mock: red pill and danger ring', async () => {
    const day = {
      ...summary('2026-11-16'),
      consumed: { caloriesKcal: 2510, proteinG: 176, carbsG: 130, fatG: 42 },
      remaining: { caloriesKcal: -60, proteinG: -1, carbsG: 120, fatG: 28 },
    };
    mockFetch(200, day);
    renderPage('/', <TodayPage />);

    const hero = await screen.findByRole('region', { name: 'Calories' });
    expect(within(hero).getByText('2,510')).toBeInTheDocument();
    const pill = within(hero).getByText('60 over');
    expect(pill).toHaveClass('over');

    const dials = screen.getByRole('group', { name: 'Macros' });
    expect(within(dials).getByText('100%')).toBeInTheDocument(); // capped at 100 when over
    expect(within(dials).getByText('176 / 175 g')).toBeInTheDocument();
    expect(dials.querySelector('.ring.over')).toBeInTheDocument();
  });

  it('navigates between past days with ‹ / › and recomputes the screen', async () => {
    // Every daily-summary request answers with the day it asked for.
    const fetchMock = mockFetch(200, summary('2026-11-16')).mockImplementation(async (url: string) =>
      new Response(JSON.stringify(
        url === '/api/auth/me' ? { error: { code: 'unauthorized' } } :
        url.startsWith('/api/weights?') ? { entries: [] } :
        summary(url === '/api/daily-summary?date=2026-11-15' ? '2026-11-15' : '2026-11-16'),
      ), { status: url === '/api/auth/me' ? 401 : 200, headers: { 'Content-Type': 'application/json' } }));
    renderPage('/', <TodayPage />);
    // Wait for the loaded screen: the "Today" heading also exists in the loading state.
    await screen.findByRole('region', { name: 'Calories' });
    expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next day' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));

    expect(fetchMock).toHaveBeenCalledWith('/api/daily-summary?date=2026-11-15', expect.anything());
    expect(await screen.findByRole('heading', { level: 1, name: 'Sunday, Nov 15' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next day' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Log weight' })).toBeInTheDocument(); // past day: no "today"

    fireEvent.click(screen.getByRole('button', { name: 'Next day' }));
    expect(fetchMock).toHaveBeenCalledWith('/api/daily-summary?date=2026-11-16', expect.anything());
    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
  });

  it('does not navigate before the signup day', async () => {
    mockFetch(200, summary('2026-10-12'));
    renderPage('/', <TodayPage />);

    expect(await screen.findByRole('button', { name: 'Previous day' })).toBeDisabled();
  });

  it('shows consumption without a budget prompt when targets are unavailable', async () => {
    mockFetch(200, { ...summary('2026-11-16'), targets: null, remaining: null });
    renderPage('/', <TodayPage />);

    const hero = await screen.findByRole('region', { name: 'Calories' });
    expect(hero).not.toHaveTextContent(/complete your profile|daily budget/i);
    expect(within(screen.getByRole('group', { name: 'Macros' })).getAllByText('—')).toHaveLength(3); // dials without targets
    const week = screen.getByRole('region', { name: 'Calories this week' });
    expect(within(week).queryByText(/goal/)).not.toBeInTheDocument(); // no dashed goal line
  });

  it('shows the weekly calories chart and the week stats', async () => {
    mockFetch(200, summary('2026-11-16'));
    renderPage('/', <TodayPage />);

    const week = await screen.findByRole('region', { name: 'Calories this week' });
    expect(await within(week).findByText('goal 2,450')).toBeInTheDocument();
    expect(within(week).getByRole('img', { name: /7 days ending 2026-11-16/ })).toBeInTheDocument();
    expect(within(week).getByText('28')).toBeInTheDocument(); // foods this week
    expect(within(week).getByText('4')).toBeInTheDocument(); // per day avg
    expect(within(week).getByText('7')).toBeInTheDocument(); // days logged
  });

  it('opens the log-weight sheet from the weight section', async () => {
    // jsdom does not implement native modal dialogs.
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };

    mockFetch(200, summary('2026-11-16'));
    renderPage('/', <TodayPage />);
    fireEvent.click(await screen.findByRole('button', { name: "Log today's weight" }));

    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getByLabelText('Weight (kg)')).toHaveValue(73.4);
    expect(sheet.getByLabelText('Date')).toHaveValue('2026-11-16');
  });

  it('sends a logged-out visitor to the login page', async () => {
    mockFetch(401, {});
    renderPage('/', <TodayPage />);

    expect(await screen.findByTestId('current-path')).toHaveTextContent('/login');
  });
});

it('shows each logged meal with its longevity score (US-22)', async () => {
  const day = summary('2026-11-16');
  mockFetch(200, { ...day, meals: day.meals.map((m, i) => ({ ...m, longevityScore: i === 1 ? 82 : null })) });
  renderPage('/', <TodayPage />);

  const meals = within(await screen.findByRole('region', { name: 'Meals' }));
  const lunch = meals.getByText('Lunch').closest<HTMLElement>('.meal-row')!;
  expect(within(lunch).getByRole('button', { name: 'Longevity score 82 — show breakdown' })).toBeInTheDocument();
  expect(meals.getAllByLabelText(/Longevity score/)).toHaveLength(1);
});
