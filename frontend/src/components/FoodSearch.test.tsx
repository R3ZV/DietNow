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

describe('food search (US-09)', () => {
  it('lists matching foods with calories and macros per 100 g', async () => {
    const fetchMock = mockFetch(200, { foods: [chicken] });
    render(<FoodSearch onSelect={vi.fn()} />);

    search('Chicken breast');

    expect(await screen.findByText(chickenText)).toBeInTheDocument();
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

describe('search filters (#62)', () => {
  beforeAll(() => {
    // jsdom does not implement native modal dialogs.
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });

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
    await screen.findByText(chickenText);

    applyFilters('Protein', 'Vegetarian', 'High protein', '< 100');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(lastUrl(fetchMock)).toBe('/api/foods?q=Chicken%20breast&sort=protein&tags=high-protein,vegetarian&maxKcal=100');
    expect(filtersButton()).toHaveAccessibleName('Filters (4 active)');
    expect(filtersButton()).toHaveClass('has-filters');
    expect(filtersButton()).toHaveFocus();
    const rows = (await screen.findAllByRole('listitem')).map((li) => li.textContent);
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
    await screen.findByText(chickenText);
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
    await screen.findByText(chickenText);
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
    await screen.findByText(chickenText);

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

    await screen.findByText(chickenText);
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

    expect(screen.getByText(tofuText)).toBeInTheDocument();
    expect(screen.queryByText(chickenText)).not.toBeInTheDocument();
  });
});
