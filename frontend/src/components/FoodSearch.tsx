import { useRef, useState, type FormEvent } from 'react';
import { errorMessage } from '../api/client';
import { DEFAULT_FOOD_FILTERS, searchFoods, type Food, type FoodFilters } from '../api/foods';
import { FoodFilterSheet } from './FoodFilterSheet';
import { activeFilterCount, loadFoodFilters, saveFoodFilters } from './foodFilters';
import './FoodSearch.css';

/**
 * Searches the food database by name and lists each match with its nutrition per 100 g (US-09).
 * Clicking a match hands that food to `onSelect` (US-10). The Filters sheet narrows and sorts
 * the results; the filters are kept for the browser tab (#62).
 */
export function FoodSearch({ onSelect }: { onSelect: (food: Food) => void }) {
  const [query, setQuery] = useState('');
  // null until the first search, so "no matches" is not shown before the user searched.
  const [foods, setFoods] = useState<Food[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [filters, setFilters] = useState(loadFoodFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The last query that returned results; applying filters searches it again.
  const [lastQuery, setLastQuery] = useState<string | null>(null);
  const latestRequest = useRef(0);
  const filterButton = useRef<HTMLButtonElement>(null);
  const activeCount = activeFilterCount(filters);

  async function runSearch(text: string, withFilters: FoodFilters) {
    const request = ++latestRequest.current;
    setError(null);
    setPending(true);
    try {
      const result = await searchFoods(text, withFilters);
      if (request !== latestRequest.current) return;
      setFoods(result.foods);
      setLastQuery(text);
    } catch (err) {
      if (request !== latestRequest.current) return;
      setError(errorMessage(err));
    }
    setPending(false);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runSearch(query, filters);
  }

  function closeFilters() {
    setFiltersOpen(false);
    filterButton.current?.focus();
  }

  function applyFilters(next: FoodFilters) {
    setFilters(next);
    saveFoodFilters(next);
    closeFilters();
    if (lastQuery !== null) void runSearch(lastQuery, next);
  }

  return (
    <div>
      <form className="form" onSubmit={handleSubmit}>
        <label>
          Search food
          <input
            type="search"
            required
            minLength={2}
            maxLength={100}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button
          ref={filterButton}
          type="button"
          aria-haspopup="dialog"
          aria-label={activeCount === 0 ? 'Filters' : `Filters (${activeCount} active)`}
          className={'filter-btn' + (activeCount > 0 ? ' has-filters' : '')}
          onClick={() => setFiltersOpen(true)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M3 5h18M6 12h12M10 19h4" />
          </svg>
        </button>
        <button type="submit" disabled={pending}>
          Search
        </button>
      </form>
      {filtersOpen && (
        <FoodFilterSheet
          value={filters}
          onApply={applyFilters}
          onReset={() => applyFilters({ ...DEFAULT_FOOD_FILTERS, tags: [] })}
          onCancel={closeFilters}
        />
      )}
      {error && (
        <p role="alert" className="status-error">
          {error}
        </p>
      )}
      {foods?.length === 0 && (
        <p className="muted">{activeCount > 0 ? 'No foods match your filters.' : 'No foods found.'}</p>
      )}
      <ul>
        {foods?.map((food) => {
          const n = food.nutrition;
          return (
            <li key={food.id}>
              <button type="button" onClick={() => onSelect(food)}>
                {`${food.name}: ${n.caloriesKcal} kcal, ${n.proteinG} g protein, ${n.carbsG} g carbs, ${n.fatG} g fat per 100 g`}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
