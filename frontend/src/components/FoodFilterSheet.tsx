import { useEffect, useRef, useState } from 'react';
import { DIET_TAGS, type DietTag, type FoodFilters, type FoodSort, type MaxKcal } from '../api/foods';
import './FoodFilterSheet.css';

const SORTS: { value: FoodSort; label: string }[] = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'protein', label: 'Protein' },
  { value: 'calories', label: 'Calories' },
];
const TAG_LABELS: Record<DietTag, string> = {
  'high-protein': 'High protein',
  vegetarian: 'Vegetarian',
  'low-fat': 'Low fat',
  'low-carb': 'Low carb',
};
const MAX_KCALS: { value: MaxKcal; label: string }[] = [
  { value: null, label: 'Any' },
  { value: 100, label: '< 100' },
  { value: 200, label: '< 200' },
  { value: 400, label: '< 400' },
];

interface Props {
  value: FoodFilters;
  onApply: (filters: FoodFilters) => void;
  onReset: () => void;
  onCancel: () => void;
}

/** Bottom sheet for choosing the food search sort, diet tags and calorie limit (#62). */
export function FoodFilterSheet({ value, onApply, onReset, onCancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    return () => sheet.close();
  }, []);

  function toggleTag(tag: DietTag) {
    setDraft((d) => ({ ...d, tags: d.tags.includes(tag) ? d.tags.filter((t) => t !== tag) : [...d.tags, tag] }));
  }

  return <dialog ref={dialog} className="filter-sheet" aria-labelledby="filter-sheet-title"
    onCancel={(event) => { event.preventDefault(); onCancel(); }}>
    <h2 id="filter-sheet-title">Filters</h2>
    <fieldset>
      <legend>Sort by</legend>
      <div className="segment-row">
        {SORTS.map((s) => <label key={s.value} className="segment">
          <input type="radio" name="food-sort" checked={draft.sort === s.value}
            onChange={() => setDraft((d) => ({ ...d, sort: s.value }))} />
          {s.label}
        </label>)}
      </div>
    </fieldset>
    <fieldset>
      <legend>Diet tags</legend>
      <div className="chip-row">
        {DIET_TAGS.map((tag) => <label key={tag} className="chip">
          <input type="checkbox" checked={draft.tags.includes(tag)} onChange={() => toggleTag(tag)} />
          {TAG_LABELS[tag]}
        </label>)}
      </div>
    </fieldset>
    <fieldset>
      <legend>Max kcal per 100 g</legend>
      <div className="chip-row">
        {MAX_KCALS.map((k) => <label key={k.label} className="chip">
          <input type="radio" name="food-max-kcal" checked={draft.maxKcal === k.value}
            onChange={() => setDraft((d) => ({ ...d, maxKcal: k.value }))} />
          {k.label}
        </label>)}
      </div>
    </fieldset>
    <div className="filter-actions">
      <button type="button" className="filter-reset" onClick={onReset}>Reset</button>
      <button type="button" className="filter-apply"
        onClick={() => onApply({ ...draft, tags: DIET_TAGS.filter((tag) => draft.tags.includes(tag)) })}>
        Apply
      </button>
    </div>
  </dialog>;
}
