import { fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { defaultMeal, FridgePrompt, fridgeMessage } from './FridgePrompt';

const issueMessage = 'I have eggs, cottage cheese, spinach, and whole-wheat toast. Give me a breakfast recipe.';

function renderPrompt(disabled = false) {
  const onSend = vi.fn();
  const onClose = vi.fn();
  render(<FridgePrompt disabled={disabled} onSend={onSend} onClose={onClose} />);
  const input = screen.getByRole('textbox', { name: 'Food you have' });
  const add = (text: string) => {
    fireEvent.change(input, { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  };
  const chips = () => within(screen.getByRole('list', { name: 'Your foods' })).queryAllByRole('listitem').map((li) => li.firstChild?.textContent);
  return { onSend, onClose, input, add, chips };
}

describe('Fridge prompt (US-17, issue #24)', () => {
  it('picks the meal from the hour', () => {
    expect([7, 10, 11, 15, 16, 23].map(defaultMeal)).toEqual(['breakfast', 'breakfast', 'lunch', 'lunch', 'dinner', 'dinner']);
  });

  it('writes the question from the foods and the meal', () => {
    expect(fridgeMessage(['eggs'], 'breakfast')).toBe('I have eggs. Give me a breakfast recipe.');
    expect(fridgeMessage(['eggs', 'spinach'], 'breakfast')).toBe('I have eggs and spinach. Give me a breakfast recipe.');
    expect(fridgeMessage(['eggs', 'cottage cheese', 'spinach', 'whole-wheat toast'], 'breakfast')).toBe(issueMessage);
    expect(fridgeMessage(['eggs'], 'snack')).toBe('I have eggs. Give me a snack recipe.');
  });

  it('adds foods as chips, from a comma list or with Enter, once each', () => {
    const { onSend, input, add, chips } = renderPrompt();

    add('eggs, cottage cheese');
    expect(chips()).toEqual(['eggs', 'cottage cheese']);
    expect(input).toHaveValue('');

    fireEvent.change(input, { target: { value: 'spinach' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(chips()).toEqual(['eggs', 'cottage cheese', 'spinach']);
    expect(onSend).not.toHaveBeenCalled();

    add('Eggs');
    expect(chips()).toEqual(['eggs', 'cottage cheese', 'spinach']);

    fireEvent.click(screen.getByRole('button', { name: 'Remove spinach' }));
    expect(chips()).toEqual(['eggs', 'cottage cheese']);
  });

  it('drops empty and too long parts, and keeps at most 15 foods', () => {
    const { add, chips } = renderPrompt();

    add(` , ${'x'.repeat(41)}, rice`);
    expect(chips()).toEqual(['rice']);
    add(Array.from({ length: 20 }, (_, i) => `food ${i}`).join(','));
    expect(chips()).toHaveLength(15);
  });

  it('asks for a recipe from the foods entered', () => {
    const { onSend, add } = renderPrompt();
    const submit = screen.getByRole('button', { name: 'Get a recipe' });
    expect(submit).toBeDisabled();

    add('eggs, cottage cheese');
    add('spinach');
    add('whole-wheat toast');
    fireEvent.change(screen.getByRole('combobox', { name: 'Meal' }), { target: { value: 'breakfast' } });
    fireEvent.click(submit);

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith(issueMessage);
  });

  it('closes', () => {
    const { onClose } = renderPrompt();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('cannot ask while the Coach is answering', () => {
    const { add } = renderPrompt(true);
    add('eggs');
    expect(screen.getByRole('button', { name: 'Get a recipe' })).toBeDisabled();
  });
});
