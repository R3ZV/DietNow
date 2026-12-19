import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { mockFetch } from '../test/helpers';
import { FOOD_FILTERS_KEY } from './foodFilters';
import { FoodSearch } from './FoodSearch';

const chicken = {
  id: 3,
  name: 'Chicken Breast, cooked',
  nutrition: { caloriesKcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 },
};
const chickenText = 'Chicken Breast, cooked: 165 kcal, 31 g protein, 0 g carbs, 3.6 g fat per 100 g';

function search(text: string) {
  fireEvent.change(screen.getByLabelText('Search food'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
}

beforeAll(() => {
  // jsdom does not implement native modal dialogs.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

describe('food search (US-09)', () => {
  it('lists matching foods with calories and macros per 100 g', async () => {
    const fetchMock = mockFetch(200, { foods: [chicken] });
    render(<FoodSearch onSelect={vi.fn()} />);

    search('Chicken breast');

    expect(await screen.findByRole('button', { name: chickenText })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/foods?q=Chicken%20breast', expect.anything());
  });

  it('says so when nothing matches', async () => {
    mockFetch(200, { foods: [] });
    render(<FoodSearch onSelect={vi.fn()} />);

    search('xyz');

    expect(await screen.findByText('No foods found.')).toBeInTheDocument();
  });

  it('shows nothing before the first search', () => {
    render(<FoodSearch onSelect={vi.fn()} />);

    expect(screen.queryByText('No foods found.')).not.toBeInTheDocument();
  });
});

describe('picking a food (US-10)', () => {
  it('hands the clicked food to onSelect', async () => {
    mockFetch(200, { foods: [chicken] });
    const onSelect = vi.fn();
    render(<FoodSearch onSelect={onSelect} />);

    search('Chicken breast');
    fireEvent.click(await screen.findByRole('button', { name: chickenText }));

    expect(onSelect).toHaveBeenCalledWith(chicken);
  });
});

describe('food favorites and search presentation', () => {
  it('shows the real score and saves/removes a favorite without selecting the food', async () => {
    const fetchMock = mockFetch(200, { foods: [{ ...chicken, favorite: false, longevityScore: 88 }] });
    const onSelect = vi.fn();
    render(<FoodSearch onSelect={onSelect} />);
    search('Chicken');
    const heart = await screen.findByRole('button', { name: `Favorite ${chicken.name}`, pressed: false });
    expect(screen.getByLabelText('Longevity score 88 — show breakdown')).toBeInTheDocument();

    fireEvent.click(heart);
    await waitFor(() => expect(heart).toHaveAttribute('aria-pressed', 'true'));
    expect(fetchMock).toHaveBeenCalledWith('/api/favorites/foods/3', expect.objectContaining({ method: 'PUT' }));
    expect(onSelect).not.toHaveBeenCalled();

    // A search started against older server state must not undo the saved heart.
    search('Chicken');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled());
    expect(heart).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(heart);
    await waitFor(() => expect(heart).toHaveAttribute('aria-pressed', 'false'));
    expect(fetchMock).toHaveBeenCalledWith('/api/favorites/foods/3', expect.objectContaining({ method: 'DELETE' }));
  });

  it('restores saved hearts from the server and keeps them saved when removal fails', async () => {
    mockFetch(200, { foods: [{ ...chicken, favorite: true }] });
    render(<FoodSearch onSelect={vi.fn()} />);
    search('Chicken');
    const heart = await screen.findByRole('button', { name: `Favorite ${chicken.name}`, pressed: true });
    mockFetch(500, { error: { message: 'Could not save your change.' } });
    fireEvent.click(heart);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your change.');
    expect(heart).toHaveAttribute('aria-pressed', 'true');
    expect(heart).toBeEnabled();
  });

  it('prevents duplicate favorite requests while a save is pending', async () => {
    mockFetch(200, { foods: [chicken] });
    render(<FoodSearch onSelect={vi.fn()} />);
    search('Chicken');
    const heart = await screen.findByRole('button', { name: `Favorite ${chicken.name}` });
    let finish!: (value: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    fireEvent.click(heart);
    fireEvent.click(heart);
    expect(heart).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => finish(Response.json({ foodId: 3, favorite: true })));
    expect(heart).toBeEnabled();
    expect(heart).toHaveAttribute('aria-pressed', 'true');
  });

  it('runs a suggested search without a barcode control', async () => {
    const fetchMock = mockFetch(200, { foods: [] });
    render(<FoodSearch onSelect={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Oats' }));
    await screen.findByText('No foods found.');
    expect(screen.getByLabelText('Search food')).toHaveValue('Oats');
    expect(fetchMock).toHaveBeenCalledWith('/api/foods?q=Oats', expect.anything());
    expect(screen.queryByRole('button', { name: /barcode/i })).not.toBeInTheDocument();
  });

  it('opens and closes the score insight modal from a result badge', async () => {
    mockFetch(200, { foods: [{ ...chicken, longevityScore: 88 }] });
    render(<FoodSearch onSelect={vi.fn()} />);
    search('Chicken');
    const badge = await screen.findByRole('button', { name: 'Longevity score 88 — show breakdown' });

    const scoreFetch = mockFetch(200, {
      foodId: 3,
      name: chicken.name,
      score: 88,
      tier: 'green',
      source: 'curated',
      components: [{ label: 'Lean protein', points: 88 }],
      tags: [],
      note: null,
      comparison: null,
    });
    fireEvent.click(badge);

    expect(await screen.findByRole('dialog', { name: chicken.name })).toBeInTheDocument();
    expect(scoreFetch).toHaveBeenCalledWith('/api/foods/3/score', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('search filters (#62)', () => {

  const tofu = { id: 9, name: 'Tofu, firm', nutrition: { caloriesKcal: 90, proteinG: 17, carbsG: 2, fatG: 5 } };
  const tofuText = 'Tofu, firm: 90 kcal, 17 g protein, 2 g carbs, 5 g fat per 100 g';
  const filtersButton = () => screen.getByRole('button', { name: /^Filters/ });
  const lastUrl = (fetchMock: ReturnType<typeof mockFetch>) => fetchMock.mock.calls.at(-1)?.[0];

  function pick(name: string) {
    const input = screen.queryByRole('radio', { name }) ?? screen.getByRole('checkbox', { name });
    fireEvent.click(input);
  }
  function applyFilters(...names: string[]) {
    fireEvent.click(filtersButton());
    names.forEach(pick);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  }

  it('shows an inactive Filters button that opens the sheet without searching', () => {
    const fetchMock = mockFetch(200, { foods: [] });
    render(<FoodSearch onSelect={vi.fn()} />);

    expect(filtersButton()).toHaveAccessibleName('Filters');
    expect(filtersButton()).not.toHaveClass('has-filters');
    expect(filtersButton()).toHaveAttribute('aria-haspopup', 'dialog');
    fireEvent.click(filtersButton());

    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('re-runs the last search with the applied filters', async () => {
    const fetchMock = mockFetch(200, { foods: [tofu, chicken] });
    const onSelect = vi.fn();
    render(<FoodSearch onSelect={onSelect} />);
    search('Chicken breast');
    await screen.findByRole('button', { name: chickenText });

    applyFilters('Protein', 'Vegetarian', 'High protein', '< 100');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(lastUrl(fetchMock)).toBe('/api/foods?q=Chicken%20breast&sort=protein&tags=high-protein,vegetarian&maxKcal=100');
    expect(filtersButton()).toHaveAccessibleName('Filters (4 active)');
    expect(filtersButton()).toHaveClass('has-filters');
    expect(filtersButton()).toHaveFocus();
    const rows = (await screen.findAllByRole('listitem')).map((li) => li.querySelector('.food-result-main')?.getAttribute('aria-label'));
    expect(rows).toEqual([tofuText, chickenText]);
    fireEvent.click(screen.getByRole('button', { name: tofuText }));
    expect(onSelect).toHaveBeenCalledWith(tofu);
  });

  it('does not search when filters are applied before any search', () => {
    const fetchMock = mockFetch(200, { foods: [] });
    render(<FoodSearch onSelect={vi.fn()} />);

    applyFilters('Protein');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(filtersButton()).toHaveAccessibleName('Filters (1 active)');
  });

  it('re-runs the last submitted query, not the edited input', async () => {
    const fetchMock = mockFetch(200, { foods: [chicken] });
    render(<FoodSearch onSelect={vi.fn()} />);
    search('Chicken breast');
    await screen.findByRole('button', { name: chickenText });
    fireEvent.change(screen.getByLabelText('Search food'), { target: { value: 'Rice' } });

    applyFilters('Low fat');

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(lastUrl(fetchMock)).toBe('/api/foods?q=Chicken%20breast&tags=low-fat');
  });

  it('resets to the defaults and searches again without filters', async () => {
    sessionStorage.setItem(FOOD_FILTERS_KEY, JSON.stringify({ sort: 'calories', tags: ['low-carb'], maxKcal: 200 }));
    const fetchMock = mockFetch(200, { foods: [chicken] });
    render(<FoodSearch onSelect={vi.fn()} />);
    search('Chicken breast');
    await screen.findByRole('button', { name: chickenText });
    expect(lastUrl(fetchMock)).toBe('/api/foods?q=Chicken%20breast&sort=calories&tags=low-carb&maxKcal=200');

    fireEvent.click(filtersButton());
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(filtersButton()).toHaveAccessibleName('Filters');
    expect(filtersButton()).not.toHaveClass('has-filters');
    expect(filtersButton()).toHaveFocus();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(lastUrl(fetchMock)).toBe('/api/foods?q=Chicken%20breast');
  });

  it('keeps the filters when the sheet is cancelled', async () => {
    const fetchMock = mockFetch(200, { foods: [chicken] });
    render(<FoodSearch onSelect={vi.fn()} />);
    search('Chicken breast');
    await screen.findByRole('button', { name: chickenText });

    fireEvent.click(filtersButton());
    pick('Vegetarian');
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(filtersButton()).toHaveAccessibleName('Filters');
    expect(filtersButton()).toHaveFocus();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('remembers the filters when mounted again', async () => {
    mockFetch(200, { foods: [] });
    const { unmount } = render(<FoodSearch onSelect={vi.fn()} />);
    applyFilters('Low fat');
    unmount();
    expect(sessionStorage.getItem(FOOD_FILTERS_KEY)).not.toBeNull();

    const fetchMock = mockFetch(200, { foods: [chicken] });
    render(<FoodSearch onSelect={vi.fn()} />);
    expect(filtersButton()).toHaveAccessibleName('Filters (1 active)');
    search('Chicken breast');

    await screen.findByRole('button', { name: chickenText });
    expect(lastUrl(fetchMock)).toBe('/api/foods?q=Chicken%20breast&tags=low-fat');
  });

  it('says the filters exclude everything when nothing matches them', async () => {
    mockFetch(200, { foods: [] });
    render(<FoodSearch onSelect={vi.fn()} />);
    applyFilters('Vegetarian');

    search('Chicken breast');

    expect(await screen.findByText('No foods match your filters.')).toBeInTheDocument();
    expect(screen.queryByText('No foods found.')).not.toBeInTheDocument();
  });

  it('shows only the latest response when an older one arrives late', async () => {
    const pending: ((foods: unknown[]) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => {
      pending.push((foods) => resolve(new Response(JSON.stringify({ foods }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      })));
    })));
    render(<FoodSearch onSelect={vi.fn()} />);
    search('Chicken breast');
    await act(async () => pending[0]([chicken]));
    applyFilters('High protein');
    applyFilters('Low fat');
    expect(pending).toHaveLength(3);

    await act(async () => pending[2]([tofu]));
    await act(async () => pending[1]([chicken]));

    expect(screen.getByRole('button', { name: tofuText })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: chickenText })).not.toBeInTheDocument();
  });
});
