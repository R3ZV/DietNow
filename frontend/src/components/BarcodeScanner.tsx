import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, errorMessage } from '../api/client';
import { getFoodByBarcode, type ScannedFood } from '../api/foods';
import type { MealType, NewMealEntry } from '../api/tracker';
import { ProductSheet } from './ProductSheet';
import { useBarcodeCamera } from './useBarcodeCamera';
import './BarcodeScanner.css';

export interface ScanTarget {
  /** The meal the user is adding to; the sheet can change it. */
  meal: MealType;
  meals: { value: MealType; label: string }[];
  /** For example "Add to today". */
  addLabel: string;
  /** Logs the portion; a rejection keeps the sheet open and shows why. */
  onAdd: (entry: Omit<NewMealEntry, 'date'>) => Promise<unknown>;
}

interface Props extends ScanTarget {
  onClose: () => void;
  /** The user gave up on the barcode and wants the text search. */
  onSearch: () => void;
}

type Lookup =
  | { status: 'scanning' }
  | { status: 'loading' }
  | { status: 'found'; food: ScannedFood }
  | { status: 'missing' | 'failed'; code: string; message: string };

/** Full-screen barcode scanner with the product sheet on a hit (mock section 4). */
export function BarcodeScanner({ onClose, onSearch, ...target }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [lookup, setLookup] = useState<Lookup>({ status: 'scanning' });
  const [typed, setTyped] = useState('');
  const camera = useBarcodeCamera(lookup.status === 'scanning', (code) => void find(code));

  useEffect(() => {
    const screen = dialog.current!;
    screen.showModal();
    return () => screen.close();
  }, []);

  async function find(code: string) {
    setLookup({ status: 'loading' });
    try {
      const { food } = await getFoodByBarcode(code);
      setLookup({ status: 'found', food });
    } catch (err) {
      const invalid = err instanceof ApiError && err.status === 400;
      const missing = invalid || (err instanceof ApiError && err.status === 404);
      setLookup({
        status: missing ? 'missing' : 'failed',
        code,
        message: invalid ? 'That is not a valid EAN or UPC barcode. Check the number and try again.' : errorMessage(err),
      });
    }
  }

  function submitTyped(event: FormEvent) {
    event.preventDefault();
    void find(typed.trim());
  }

  const scanAgain = () => setLookup({ status: 'scanning' });
  const hint = {
    scanning: camera.ready ? 'Point your camera at the barcode' : 'Starting camera…',
    loading: 'Looking up product…',
    found: 'Barcode found',
    missing: 'Product not found',
    failed: 'Lookup failed',
  }[lookup.status];

  return <dialog ref={dialog} className="scan-screen" aria-labelledby="scan-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="add-food-header">
      <h1 id="scan-title">Scan barcode</h1>
      <button type="button" className="add-food-close" aria-label="Close scanner" onClick={onClose}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>
    </header>
    <div className={'viewfinder' + (lookup.status === 'scanning' ? '' : ' dimmed')}>
      <video ref={camera.video} muted playsInline aria-hidden="true" />
      <span className="corner tl" /><span className="corner tr" /><span className="corner bl" /><span className="corner br" />
      {lookup.status === 'scanning' && camera.ready && <div className="scanline" />}
      {!camera.error && <p className="scan-hint" role="status">{hint}</p>}
    </div>
    {camera.error && <p role="alert" className="status-error">{camera.error}</p>}
    <p className="scan-source">Scanned products come from Open Food Facts — same scores, same add flow.</p>
    <form className="scan-manual" onSubmit={submitTyped}>
      <label>Or type the barcode number
        <input inputMode="numeric" autoComplete="off" required pattern="[0-9 ]{8,20}" title="8 to 14 digits"
          placeholder="e.g. 3017620422003" value={typed} onChange={(e) => setTyped(e.target.value)} />
      </label>
      <button type="submit" disabled={lookup.status === 'loading'}>Look up</button>
    </form>
    {lookup.status === 'found' && <ProductSheet food={lookup.food} {...target} onScanAgain={scanAgain} />}
    {lookup.status === 'missing' && <LookupProblem title="Product not found" message={lookup.message} onDismiss={scanAgain}>
      <button type="button" onClick={scanAgain}>Scan again</button>
      <button type="button" className="scan-primary" onClick={onSearch}>Search by name</button>
    </LookupProblem>}
    {lookup.status === 'failed' && <LookupProblem title="Lookup failed" message={lookup.message} onDismiss={scanAgain}>
      <button type="button" onClick={onSearch}>Search by name</button>
      <button type="button" className="scan-primary" onClick={() => void find(lookup.code)}>Try again</button>
    </LookupProblem>}
  </dialog>;
}

function LookupProblem({ title, message, onDismiss, children }: {
  title: string; message: string; onDismiss: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    return () => sheet.close();
  }, []);
  return <dialog ref={dialog} className="scan-sheet" aria-labelledby="scan-problem-title"
    onCancel={(event) => { event.preventDefault(); onDismiss(); }}>
    <h2 id="scan-problem-title">{title}</h2>
    <p className="muted">{message}</p>
    <div className="scan-actions">{children}</div>
  </dialog>;
}
