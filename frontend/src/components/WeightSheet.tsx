import { useEffect, useRef, useState, type FormEvent } from 'react';
import { errorMessage } from '../api/client';
import { saveWeight } from '../api/tracker';
import './WeightSheet.css';

interface Props {
  title: string;
  day: string;
  minDate?: string;
  maxDate?: string;
  weightKg: number | null;
  onCancel: () => void;
  onSaved: (day: string) => void;
}

export function WeightSheet({ title, day, minDate, maxDate, weightKg, onCancel, onSaved }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [date, setDate] = useState(day);
  const [weight, setWeight] = useState(weightKg?.toFixed(1) ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const kg = Number(weight);
  const valid = kg >= 30 && kg <= 300 && Number.isInteger(kg * 10);
  const validDate = !!date && (!minDate || date >= minDate) && (!maxDate || date <= maxDate);
  const invalid = weight !== '' && !valid;

  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    return () => sheet.close();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || !validDate || pending) return;
    setPending(true);
    setError('');
    try {
      await saveWeight(date, kg);
      onSaved(date);
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  return <dialog ref={dialog} className="weight-sheet" aria-labelledby="weight-title"
    onCancel={(event) => { event.preventDefault(); if (!pending) onCancel(); }}>
    <h2 id="weight-title">{title}</h2>
    <form onSubmit={submit}>
      <div className="weight-fields">
        <label>Weight (kg)
          <input type="number" inputMode="decimal" min="30" max="300" step="0.1" placeholder="e.g. 72.5" required
            aria-invalid={invalid} aria-describedby={invalid ? 'weight-hint' : undefined}
            value={weight} disabled={pending} onChange={(e) => setWeight(e.target.value)} />
        </label>
        <label>Date
          <input type="date" min={minDate} max={maxDate} required value={date} disabled={pending} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      {invalid && <p id="weight-hint" className="status-error">Enter 30–300 kg with at most one decimal place.</p>}
      {error && <p role="alert" className="status-error">{error}</p>}
      <div className="weight-actions">
        <button type="button" disabled={pending} onClick={onCancel}>Cancel</button>
        <button className="weight-primary" disabled={pending || !valid || !validDate}>{pending ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  </dialog>;
}
