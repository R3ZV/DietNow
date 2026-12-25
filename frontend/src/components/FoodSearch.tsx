import { useEffect, useRef, useState, type FormEvent } from 'react';
import { errorMessage } from '../api/client';
import { DEFAULT_FOOD_FILTERS, searchFoods, type Food, type FoodFilters } from '../api/foods';
import { BarcodeScanner, type ScanTarget } from './BarcodeScanner';
import { FoodFilterSheet } from './FoodFilterSheet';
import { FoodResultRow } from './FoodResultRow';
import { useFoodFavorites } from './useFoodFavorites';
import { activeFilterCount, loadFoodFilters, saveFoodFilters } from './foodFilters';
import './FoodSearch.css';

/**
 * Searches the food database by name and lists each match with its nutrition per 100 g (US-09).
 * Clicking a match hands that food to `onSelect` (US-10). The Filters sheet narrows and sorts
 * the results; the filters are kept for the browser tab (#62). With `scan`, a barcode button
 * opens the scanner, which logs the product itself.
 */
export function FoodSearch({ onSelect, scan }: { onSelect: (food: Food) => void; scan?: ScanTarget }) {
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
  const favorites = useFoodFavorites();
  const [scanning, setScanning] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchAfterScan = useRef(false);

  useEffect(() => {
    // Runs after the scanner has closed: a modal dialog keeps the page behind it unfocusable.
    if (scanning || !searchAfterScan.current) return;
    searchAfterScan.current = false;
    searchInput.current?.focus();
  }, [scanning]);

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
    <div className="food-search">
      <form className="food-search-bar" onSubmit={handleSubmit} role="search" aria-label="Food catalog">
        <label className="food-search-input">
          <span className="food-sr-only">Search food</span>
          <input
            ref={searchInput}
            type="search"
            placeholder="Search foods…"
            required
            minLength={2}
            maxLength={100}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button type="submit" className="food-search-submit" disabled={pending} aria-label="Search" title="Search">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" />
          </svg>
        </button>
        <button
          ref={filterButton}
          type="button"
          aria-haspopup="dialog"
          aria-label={activeCount === 0 ? 'Filters' : `Filters (${activeCount} active)`}
          className={'filter-btn' + (activeCount > 0 ? ' has-filters' : '')}
          title="Filters"
          onClick={() => setFiltersOpen(true)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M3 5h18M6 12h12M10 19h4" />
          </svg>
          {activeCount > 0 && <span className="food-filter-count" aria-hidden="true">{activeCount}</span>}
        </button>
        {scan && <button type="button" className="filter-btn scan-btn" aria-haspopup="dialog" aria-label="Scan barcode"
          title="Scan barcode" onClick={() => setScanning(true)}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M4 4v16M7 4v16M10 4v12M13 4v16M16 4v12M20 4v16" />
          </svg>
        </button>}
      </form>
      <div className="food-search-chips" role="group" aria-label="Suggested searches">
        {['Oats', 'Whey', 'Greek yogurt', 'Rice'].map((text) => <button key={text} type="button"
          onClick={() => { setQuery(text); void runSearch(text, filters); }}>{text}</button>)}
      </div>
      {filtersOpen && (
        <FoodFilterSheet
          value={filters}
          onApply={applyFilters}
          onReset={() => applyFilters({ ...DEFAULT_FOOD_FILTERS, tags: [] })}
          onCancel={closeFilters}
        />
      )}
      {scan && scanning && <BarcodeScanner {...scan} onClose={() => setScanning(false)}
        onSearch={() => { searchAfterScan.current = true; setScanning(false); }} />}
      {error && (
        <p role="alert" className="status-error">
          {error}
        </p>
      )}
      {favorites.error && <p role="alert" className="status-error">{favorites.error}</p>}
      <p className="food-sr-only" role="status">{favorites.notice}</p>
      <div className="food-search-caption" role="status">
        <span>{pending ? 'Searching…' : foods ? `${foods.length} ${foods.length === 1 ? 'result' : 'results'}` : 'Find your next food'}</span>
        {foods && foods.length > 0 && <span>Per 100 g</span>}
      </div>
      {foods === null && !pending && <div className="food-search-empty">
        <p>What’s on your plate?</p>
        <span>Search for a food or try a suggestion above. Tap a result to choose your portion.</span>
      </div>}
      {foods?.length === 0 && (
        <p className="muted">{activeCount > 0 ? 'No foods match your filters.' : 'No foods found.'}</p>
      )}
      <ul className="food-results" aria-label="Food results" aria-busy={pending}>
        {foods?.map((food) => <FoodResultRow key={food.id} food={food}
          favorite={favorites.isFavorite(food)} pending={favorites.pending.includes(food.id)}
          onFavorite={() => void favorites.toggle(food)} onSelect={() => onSelect(food)} />)}
      </ul>
      {!!foods?.length && <p className="food-search-footnote">Longevity scores 0–100 · Tap ♡ to save a food to Favorites.</p>}
    </div>
  );
}
