import { useState, type FormEvent, type KeyboardEvent } from 'react';
import type { MealType } from '../api/tracker';
import './FridgePrompt.css';

/** Same limits as the backend's show_recipe onHand check. */
const MAX_ITEM_CHARS = 40;
const MAX_ITEMS = 15;

const meals: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

/** The meal a fridge recipe is most likely for at this hour. */
// The form's helpers live with it; fast refresh reloading this file fully is fine.
// eslint-disable-next-line react-refresh/only-export-components
export function defaultMeal(hour: number): MealType {
  if (hour < 11) return 'breakfast';
  if (hour < 16) return 'lunch';
  return 'dinner';
}

/** The question sent to the Coach: "I have eggs and spinach. Give me a breakfast recipe." */
// eslint-disable-next-line react-refresh/only-export-components
export function fridgeMessage(items: string[], meal: MealType): string {
  const list = items.length < 3
    ? items.join(' and ')
    : `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
  return `I have ${list}. Give me a ${meal} recipe.`;
}

interface FridgePromptProps {
  /** Set while the Coach is answering. */
  disabled: boolean;
  onSend: (message: string) => void;
  onClose: () => void;
}

/**
 * "Recipe from my fridge" (US-17): the user lists the foods they have and picks
 * the meal; the Coach gets one plain question built from them.
 */
export function FridgePrompt({ disabled, onSend, onClose }: FridgePromptProps) {
  const [draft, setDraft] = useState('');
  const [items, setItems] = useState<string[]>([]);
  const [meal, setMeal] = useState<MealType>(() => defaultMeal(new Date().getHours()));

  function add() {
    const next = [...items];
    for (const part of draft.split(',')) {
      const item = part.trim();
      if (!item || item.length > MAX_ITEM_CHARS) continue;
      if (next.some((s) => s.toLowerCase() === item.toLowerCase())) continue;
      if (next.length < MAX_ITEMS) next.push(item);
    }
    setItems(next);
    setDraft('');
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    event.preventDefault(); // Enter adds the food; it must not send the form
    add();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (items.length > 0 && !disabled) onSend(fridgeMessage(items, meal));
  }

  return (
    <form className="fridge-prompt" aria-label="Cook from my fridge" onSubmit={submit}>
      <div className="fridge-add">
        <input
          aria-label="Food you have"
          placeholder="e.g. eggs, spinach"
          maxLength={200}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <button type="button" onClick={add}>Add</button>
      </div>
      <ul className="fridge-items" aria-label="Your foods">
        {items.map((item) => (
          <li key={item}>
            <span>{item}</span>
            <button type="button" aria-label={`Remove ${item}`} onClick={() => setItems(items.filter((s) => s !== item))}>×</button>
          </li>
        ))}
      </ul>
      <div className="fridge-actions">
        <select aria-label="Meal" value={meal} onChange={(event) => setMeal(event.target.value as MealType)}>
          {meals.map((m) => <option key={m} value={m}>{m[0].toUpperCase() + m.slice(1)}</option>)}
        </select>
        <button type="submit" className="fridge-send" disabled={items.length === 0 || disabled}>Get a recipe</button>
        <button type="button" onClick={onClose}>Close</button>
      </div>
    </form>
  );
}
