import { createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { DEFAULT_FOOD_FILTERS, type FoodFilters } from '../api/foods';
import { FoodFilterSheet } from './FoodFilterSheet';

beforeAll(() => {
  // jsdom does not implement native modal dialogs.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

function renderSheet(value: FoodFilters = DEFAULT_FOOD_FILTERS) {
  const props = { value, onApply: vi.fn(), onReset: vi.fn(), onCancel: vi.fn() };
  render(<FoodFilterSheet {...props} />);
  return props;
}

const group = (name: string) => within(screen.getByRole('group', { name }));

describe('food filter sheet (#62)', () => {
  it('shows the sort, diet tag and calorie groups with the defaults checked', () => {
    renderSheet();

    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeInTheDocument();
    const sort = group('Sort by');
    expect(sort.getAllByRole('radio').map((r) => r.closest('label')?.textContent))
      .toEqual(['Relevance', 'Protein', 'Calories']);
    expect(sort.getByRole('radio', { name: 'Relevance' })).toBeChecked();
    const tags = group('Diet tags');
    for (const name of ['High protein', 'Vegetarian', 'Low fat', 'Low carb']) {
      expect(tags.getByRole('checkbox', { name })).not.toBeChecked();
    }
    const kcal = group('Max kcal per 100 g');
    expect(kcal.getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual(['Any', '< 100', '< 200', '< 400']);
    expect(kcal.getByRole('radio', { name: 'Any' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument();
  });

  it('reflects the current filters', () => {
    renderSheet({ sort: 'protein', tags: ['vegetarian', 'low-fat'], maxKcal: 200 });

    expect(group('Sort by').getByRole('radio', { name: 'Protein' })).toBeChecked();
    expect(group('Diet tags').getByRole('checkbox', { name: 'Vegetarian' })).toBeChecked();
    expect(group('Diet tags').getByRole('checkbox', { name: 'Low fat' })).toBeChecked();
    expect(group('Diet tags').getByRole('checkbox', { name: 'High protein' })).not.toBeChecked();
    expect(group('Max kcal per 100 g').getByRole('radio', { name: '< 200' })).toBeChecked();
  });

  it('applies the chosen filters with tags in canonical order', () => {
    const props = renderSheet();

    fireEvent.click(screen.getByRole('radio', { name: 'Calories' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Low carb' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'High protein' }));
    fireEvent.click(screen.getByRole('radio', { name: '< 400' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(props.onApply).toHaveBeenCalledWith({ sort: 'calories', tags: ['high-protein', 'low-carb'], maxKcal: 400 });
  });

  it('unselects a tag clicked twice', () => {
    const props = renderSheet();

    fireEvent.click(screen.getByRole('checkbox', { name: 'High protein' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'High protein' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    expect(props.onApply).toHaveBeenCalledWith(DEFAULT_FOOD_FILTERS);
  });

  it('resets without applying the draft', () => {
    const props = renderSheet({ sort: 'protein', tags: [], maxKcal: null });

    fireEvent.click(screen.getByRole('checkbox', { name: 'Vegetarian' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));

    expect(props.onReset).toHaveBeenCalled();
    expect(props.onApply).not.toHaveBeenCalled();
  });

  it('cancels on Escape without applying', () => {
    const props = renderSheet();
    const dialog = screen.getByRole('dialog');

    fireEvent.click(screen.getByRole('checkbox', { name: 'Vegetarian' }));
    const cancel = createEvent('cancel', dialog, { cancelable: true });
    fireEvent(dialog, cancel);

    expect(cancel.defaultPrevented).toBe(true);
    expect(props.onCancel).toHaveBeenCalled();
    expect(props.onApply).not.toHaveBeenCalled();
  });
});
