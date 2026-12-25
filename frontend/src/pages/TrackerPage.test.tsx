import { fireEvent, screen, within } from '@testing-library/react';
import { mockFetch, renderPage } from '../test/helpers';
import { TrackerPage } from './TrackerPage';

/** A /api/daily-summary response: one 80 g, 300 kcal entry at breakfast, the other meals empty. */
function summary(date: string, foodName = 'Oatmeal') {
  return {
    date, accountCreatedOn: '2026-10-12',
    consumed: { caloriesKcal: 300, proteinG: 10, carbsG: 50, fatG: 5 },
    targets: { caloriesKcal: 3000, proteinG: 140, carbsG: 450, fatG: 70 },
    remaining: { caloriesKcal: 2700, proteinG: 130, carbsG: 400, fatG: 65 },
    meals: [
      {
        mealType: 'breakfast',
        entries: [{ id: 1, foodName, portionGrams: 80, nutrition: { caloriesKcal: 300 } }],
        subtotal: { caloriesKcal: 300 },
      },
      { mealType: 'lunch', entries: [], subtotal: { caloriesKcal: 0 } },
      { mealType: 'dinner', entries: [], subtotal: { caloriesKcal: 0 } },
      { mealType: 'snack', entries: [], subtotal: { caloriesKcal: 0 } },
    ],
  };
}

describe('tracker page (US-08)', () => {
  it("shows today's four meals, each with its calorie subtotal and an Add Food button", async () => {
    const fetchMock = mockFetch(200, summary('2026-11-16'));
    renderPage('/tracker', <TrackerPage />);

    const breakfast = await screen.findByRole('region', { name: 'Breakfast' });
    expect(within(breakfast).getByText('300 kcal')).toBeInTheDocument();
    expect(within(breakfast).getByText('Oatmeal, 80 g, 300 kcal')).toBeInTheDocument();

    for (const meal of ['Breakfast', 'Lunch', 'Dinner', 'Snacks']) {
      const section = screen.getByRole('region', { name: meal });
      expect(within(section).getByRole('button', { name: 'Add Food' })).toBeInTheDocument();
    }
    for (const meal of ['Lunch', 'Dinner', 'Snacks']) {
      expect(within(screen.getByRole('region', { name: meal })).getByText('0 kcal')).toBeInTheDocument();
    }
    // No date sent: the backend picks "today" in the user's own time zone.
    expect(fetchMock).toHaveBeenCalledWith('/api/daily-summary', expect.anything());
  });

  it('shows the meals of the date picked in the date selector', async () => {
    mockFetch(200, summary('2026-11-16'));
    renderPage('/tracker', <TrackerPage />);
    const dateInput = await screen.findByLabelText('Date');
    expect(dateInput).toHaveValue('2026-11-16');

    const fetchMock = mockFetch(200, { ...summary('2026-11-15', 'Eggs'), remaining: { caloriesKcal: 1200, proteinG: 60, carbsG: 200, fatG: 25 } });
    fireEvent.change(dateInput, { target: { value: '2026-11-15' } });

    expect(await screen.findByText('Eggs, 80 g, 300 kcal')).toBeInTheDocument();
    expect(screen.getByText('1200 kcal Remaining')).toBeInTheDocument();
    expect(screen.getByLabelText('Date')).toHaveValue('2026-11-15');
    expect(fetchMock).toHaveBeenCalledWith('/api/daily-summary?date=2026-11-15', expect.anything());
  });

  it('allows the signup day but not earlier dates in the calorie tracker', async () => {
    const fetch = mockFetch(200, summary('2026-11-16'));
    renderPage('/tracker', <TrackerPage />);
    const picker = await screen.findByLabelText('Date');
    expect(picker).toHaveAttribute('min', '2026-10-12');
    fireEvent.change(picker, { target: { value: '2026-10-11' } });
    expect(picker).toHaveValue('2026-11-16');
    expect(fetch).not.toHaveBeenCalledWith('/api/daily-summary?date=2026-10-11', expect.anything());

    mockFetch(200, summary('2026-10-12', 'Eggs'));
    fireEvent.change(picker, { target: { value: '2026-10-12' } });
    expect(await screen.findByText('Eggs, 80 g, 300 kcal')).toBeInTheDocument();
    expect(picker).toHaveValue('2026-10-12');
  });

  it('keeps today as the upper limit while browsing past calorie totals', async () => {
    mockFetch(200, summary('2026-11-16'));
    renderPage('/tracker', <TrackerPage />);
    const picker = await screen.findByLabelText('Date');
    const fetch = mockFetch(200, summary('2026-11-15', 'Eggs'));
    fireEvent.change(picker, { target: { value: '2026-11-15' } });
    await screen.findByText('Eggs, 80 g, 300 kcal');
    expect(picker).toHaveAttribute('max', '2026-11-16');
    fireEvent.change(picker, { target: { value: '2026-11-17' } });
    expect(picker).toHaveValue('2026-11-15');
    expect(fetch).not.toHaveBeenCalledWith('/api/daily-summary?date=2026-11-17', expect.anything());
  });

  it('clears an old error once another day loads', async () => {
    mockFetch(200, summary('2026-11-16'));
    renderPage('/tracker', <TrackerPage />);
    const dateInput = await screen.findByLabelText('Date');

    mockFetch(500, { error: { code: 'internal', message: 'something went wrong' } });
    fireEvent.change(dateInput, { target: { value: '2026-11-15' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('something went wrong');

    mockFetch(200, summary('2026-11-14', 'Eggs'));
    fireEvent.change(dateInput, { target: { value: '2026-11-14' } });
    expect(await screen.findByText('Eggs, 80 g, 300 kcal')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('sends a logged-out visitor to the login page', async () => {
    mockFetch(401, { error: { code: 'unauthenticated', message: 'authentication required' } });
    renderPage('/tracker', <TrackerPage />);

    expect(await screen.findByTestId('current-path')).toHaveTextContent('/login');
  });
});

describe('adding food from the tracker (US-09)', () => {
  it('logs a portion from the + tab into the selected meal and returns to Stats', async () => {
    mockFetch(200, summary('2026-11-16'));
    renderPage('/add', <TrackerPage addOnly />);
    fireEvent.change(await screen.findByLabelText('Meal'), { target: { value: 'dinner' } });
    const fetchMock = mockFetch(200, { foods: [{ id: 2, name: 'Rice', nutrition: { caloriesKcal: 130, proteinG: 3, carbsG: 28, fatG: 0 } }] });
    fireEvent.change(screen.getByLabelText('Search food'), { target: { value: 'Rice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Rice:/ }));
    fireEvent.change(screen.getByLabelText('Grams of Rice'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByTestId('current-path')).toHaveTextContent('/');
    expect(fetchMock).toHaveBeenCalledWith('/api/meals', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ date: '2026-11-16', mealType: 'dinner', foodId: 2, grams: 100 }),
    }));
  });

  it('opens the food search under the meal whose Add Food was tapped', async () => {
    mockFetch(200, summary('2026-11-16'));
    renderPage('/tracker', <TrackerPage />);
    const lunch = await screen.findByRole('region', { name: 'Lunch' });

    fireEvent.click(within(lunch).getByRole('button', { name: 'Add Food' }));
    mockFetch(200, {
      foods: [
        {
          id: 3,
          name: 'Chicken Breast, cooked',
          nutrition: { caloriesKcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 },
        },
      ],
    });
    fireEvent.change(within(lunch).getByLabelText('Search food'), { target: { value: 'Chicken breast' } });
    fireEvent.click(within(lunch).getByRole('button', { name: 'Search' }));

    expect(
      await within(lunch).findByRole('button', {
        name: 'Chicken Breast, cooked: 165 kcal, 31 g protein, 0 g carbs, 3.6 g fat per 100 g',
      }),
    ).toBeInTheDocument();
    // Only the tapped meal gets a search box.
    expect(screen.getAllByLabelText('Search food')).toHaveLength(1);
  });
});

describe('logging portions (US-10)', () => {
  it("shows the day's calorie total", async () => {
    mockFetch(200, summary('2026-11-16'));
    renderPage('/tracker', <TrackerPage />);

    expect(await screen.findByText('Total: 300 kcal')).toBeInTheDocument();
  });

  it('logs 80 g of oatmeal at breakfast and updates the subtotal and the total (scenario 1)', async () => {
    mockFetch(200, emptyDay('2026-11-16'));
    renderPage('/tracker', <TrackerPage />);
    const breakfast = await screen.findByRole('region', { name: 'Breakfast' });

    fireEvent.click(within(breakfast).getByRole('button', { name: 'Add Food' }));
    mockFetch(200, {
      foods: [{ id: 1, name: 'Oatmeal', nutrition: { caloriesKcal: 375, proteinG: 13, carbsG: 68, fatG: 7 } }],
    });
    fireEvent.change(within(breakfast).getByLabelText('Search food'), { target: { value: 'Oatmeal' } });
    fireEvent.click(within(breakfast).getByRole('button', { name: 'Search' }));
    fireEvent.click(await within(breakfast).findByRole('button', { name: /^Oatmeal:/ }));

    // From here on the backend answers both the POST and the reload with the updated day.
    const fetchMock = mockFetch(200, summary('2026-11-16'));
    fireEvent.change(within(breakfast).getByLabelText('Grams of Oatmeal'), { target: { value: '80' } });
    fireEvent.click(within(breakfast).getByRole('button', { name: 'Add' }));

    expect(await within(breakfast).findByText('Oatmeal, 80 g, 300 kcal')).toBeInTheDocument();
    expect(within(breakfast).getByText('300 kcal')).toBeInTheDocument();
    expect(screen.getByText('Total: 300 kcal')).toBeInTheDocument();
    expect(screen.getByText('2700 kcal Remaining')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Protein progress' })).toHaveAttribute('value', '10');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/meals',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ date: '2026-11-16', mealType: 'breakfast', foodId: 1, grams: 80 }),
      }),
    );
    expect(screen.queryByLabelText('Search food')).not.toBeInTheDocument();
  });

  it('removes a logged entry and updates the totals (scenario 2)', async () => {
    mockFetch(200, summary('2026-11-16'));
    renderPage('/tracker', <TrackerPage />);
    const breakfast = await screen.findByRole('region', { name: 'Breakfast' });

    // The backend answers both the DELETE and the reload with the day after removal.
    const fetchMock = mockFetch(200, emptyDay('2026-11-16'));
    fireEvent.click(within(breakfast).getByRole('button', { name: 'Delete Oatmeal' }));

    expect(await screen.findByText('Total: 0 kcal')).toBeInTheDocument();
    expect(screen.getByText('3000 kcal Remaining')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Protein progress' })).toHaveAttribute('value', '0');
    expect(within(breakfast).queryByText('Oatmeal, 80 g, 300 kcal')).not.toBeInTheDocument();
    expect(within(breakfast).getByText('0 kcal')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/meals/1', expect.objectContaining({ method: 'DELETE' }));
  });
});

describe('weight logging (US-12)', () => {
  const day = '2026-11-16';
  beforeAll(() => {
    // jsdom does not implement native modal dialogs.
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });

  async function openSheet() {
    mockFetch(200, { ...summary(day), weightKg: 73 });
    renderPage('/tracker', <TrackerPage />);
    fireEvent.click(await screen.findByRole('button', { name: "Log today's weight" }));
    return within(screen.getByRole('dialog'));
  }

  it('prefills the viewed day and weight, and refreshes the chart average after saving', async () => {
    const sheet = await openSheet();
    expect(sheet.getByLabelText('Date')).toHaveValue(day);
    expect(sheet.getByLabelText('Weight (kg)')).toHaveValue(73);
    fireEvent.change(sheet.getByLabelText('Weight (kg)'), { target: { value: '73.4' } });
    const updated = { ...summary(day), weightKg: 73.4 };
    const fetch = mockFetch(200, updated).mockImplementation(async url => Response.json(
      url.startsWith('/api/weights?') ? { entries: [
        { loggedOn: '2026-11-15', weightKg: 73 }, { loggedOn: day, weightKg: 73.4 },
      ] } : updated));
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('73.2 kg')).toBeInTheDocument();
    expect(screen.queryByText('73.4 kg')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(`/api/weights/${day}`, expect.objectContaining({ method: 'PUT', body: '{"weightKg":73.4}' }));
  });

  it('blocks invalid weights; cancel discards edits without a request', async () => {
    const sheet = await openSheet();
    const fetch = mockFetch(200, {});
    for (const value of ['29.9', '300.1', '73.45']) {
      fireEvent.change(sheet.getByLabelText('Weight (kg)'), { target: { value } });
      expect(sheet.getByLabelText('Weight (kg)')).toHaveAccessibleDescription(/30–300 kg/);
      expect(sheet.getByRole('button', { name: 'Save' })).toBeDisabled();
    }
    fireEvent.click(sheet.getByRole('button', { name: 'Cancel' }));
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('73.0 kg')).not.toBeInTheDocument();
  });

  it('preserves the entered weight and date after a failed save', async () => {
    const sheet = await openSheet();
    fireEvent.change(sheet.getByLabelText('Weight (kg)'), { target: { value: '72.9' } });
    fireEvent.change(sheet.getByLabelText('Date'), { target: { value: '2026-11-15' } });
    const fetch = mockFetch(500, { error: { message: 'Save failed' } });
    fireEvent.click(sheet.getByRole('button', { name: 'Save' }));
    expect(await sheet.findByRole('alert')).toHaveTextContent('Save failed');
    expect(sheet.getByLabelText('Weight (kg)')).toHaveValue(72.9);
    expect(sheet.getByLabelText('Date')).toHaveValue('2026-11-15');
    expect(fetch).toHaveBeenCalledWith('/api/weights/2026-11-15', expect.anything());
    expect(sheet.getByRole('button', { name: 'Save' })).toBeEnabled();
  });
});

/** A /api/daily-summary response with nothing logged. */
function emptyDay(date: string) {
  return {
    date,
    consumed: { caloriesKcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
    targets: { caloriesKcal: 3000, proteinG: 140, carbsG: 450, fatG: 70 },
    remaining: { caloriesKcal: 3000, proteinG: 140, carbsG: 450, fatG: 70 },
    meals: ['breakfast', 'lunch', 'dinner', 'snack'].map((mealType) => ({
      mealType,
      entries: [],
      subtotal: { caloriesKcal: 0 },
    })),
  };
}

describe('food search filters across add-flow steps (#62)', () => {
  beforeAll(() => {
    // jsdom does not implement native modal dialogs.
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });
  const chicken = { id: 3, name: 'Chicken Breast, cooked', nutrition: { caloriesKcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 } };

  function applyFilter(name: string) {
    fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
    fireEvent.click(screen.getByRole(name === 'Protein' ? 'radio' : 'checkbox', { name }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  }

  it('keeps the filters after picking a food and opening another meal', async () => {
    mockFetch(200, summary('2026-11-16'));
    renderPage('/tracker', <TrackerPage />);
    const lunch = await screen.findByRole('region', { name: 'Lunch' });
    fireEvent.click(within(lunch).getByRole('button', { name: 'Add Food' }));
    applyFilter('High protein');
    mockFetch(200, { foods: [chicken] });
    fireEvent.change(within(lunch).getByLabelText('Search food'), { target: { value: 'Chicken' } });
    fireEvent.click(within(lunch).getByRole('button', { name: 'Search' }));
    fireEvent.click(await within(lunch).findByRole('button', { name: /^Chicken Breast/ }));
    expect(within(lunch).getByLabelText('Grams of Chicken Breast, cooked')).toBeInTheDocument();

    const dinner = screen.getByRole('region', { name: 'Dinner' });
    fireEvent.click(within(dinner).getByRole('button', { name: 'Add Food' }));

    expect(within(dinner).getByRole('button', { name: 'Filters (1 active)' })).toHaveClass('has-filters');
    const fetchMock = mockFetch(200, { foods: [chicken] });
    fireEvent.change(within(dinner).getByLabelText('Search food'), { target: { value: 'Rice' } });
    fireEvent.click(within(dinner).getByRole('button', { name: 'Search' }));
    await within(dinner).findByRole('button', { name: /^Chicken Breast/ });
    expect(fetchMock).toHaveBeenCalledWith('/api/foods?q=Rice&tags=high-protein', expect.anything());
  });

  it('keeps the filters when leaving and returning to the + tab', async () => {
    mockFetch(200, summary('2026-11-16'));
    const { unmount } = renderPage('/add', <TrackerPage addOnly />);
    await screen.findByLabelText('Meal');
    applyFilter('Protein');
    unmount();

    renderPage('/add', <TrackerPage addOnly />);
    expect(await screen.findByRole('button', { name: 'Filters (1 active)' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Meal'), { target: { value: 'snack' } });
    expect(screen.getByRole('button', { name: 'Filters (1 active)' })).toBeInTheDocument();
  });
});

describe('barcode scanning', () => {
  beforeAll(() => {
    // jsdom does not implement native modal dialogs.
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });
  const bar = { id: 7, name: 'Protein bar', servingG: 60, servingUnit: 'bar', longevityScore: 50, tags: [],
    nutrition: { caloriesKcal: 358, proteinG: 33, carbsG: 27, fatG: 10 } };

  // jsdom has no camera, so these type the number instead of scanning it.
  async function lookUp() {
    fireEvent.change(await screen.findByLabelText(/barcode number/i), { target: { value: '3017620422003' } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
  }

  it('logs a scanned product to the chosen meal and returns to Today', async () => {
    mockFetch(200, { ...emptyDay('2026-11-16'), food: bar });
    renderPage('/add', <TrackerPage addOnly />);
    fireEvent.change(await screen.findByLabelText('Meal'), { target: { value: 'dinner' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan barcode' }));
    await lookUp();
    const sheet = within(await screen.findByRole('dialog', { name: 'Product found' }));
    expect(sheet.getByLabelText('Meal')).toHaveValue('dinner');
    const fetchMock = mockFetch(201, {});
    fireEvent.click(sheet.getByRole('button', { name: 'Add to today' }));
    expect(await screen.findByTestId('current-path')).toHaveTextContent('/');
    expect(fetchMock).toHaveBeenCalledWith('/api/meals', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ date: '2026-11-16', mealType: 'dinner', foodId: 7, grams: 60 }),
    }));
  });

  it('puts the cursor in the search box when an unknown product is searched by name', async () => {
    mockFetch(200, emptyDay('2026-11-16'));
    renderPage('/add', <TrackerPage addOnly />);
    fireEvent.click(await screen.findByRole('button', { name: 'Scan barcode' }));
    mockFetch(404, { error: { code: 'product_not_found', message: 'Not there.' } });
    await lookUp();
    fireEvent.click(await screen.findByRole('button', { name: 'Search by name' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Search food')).toHaveFocus();
  });
});
