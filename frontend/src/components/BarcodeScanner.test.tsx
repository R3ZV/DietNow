import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { vi } from 'vitest';
import { mockFetch } from '../test/helpers';
import { createBarcodeReader } from './barcodeReader';
import { BarcodeScanner } from './BarcodeScanner';

// The camera and the decoder do not exist in jsdom; everything else is real.
vi.mock('./barcodeReader', () => ({ createBarcodeReader: vi.fn() }));

const CODE = '3017620422003';
const bar = {
  id: 7, name: 'Protein bar', barcode: CODE, servingG: 60, servingUnit: 'bar', favorite: false, longevityScore: 50,
  tags: [{ label: 'protein', kind: 'positive' }, { label: 'processed', kind: 'negative' }, { label: 'added sugars', kind: 'negative' }],
  nutrition: { caloriesKcal: 358.4, proteinG: 33.4, carbsG: 26.6, fatG: 10 },
};
const meals = [{ value: 'breakfast' as const, label: 'Breakfast' }, { value: 'snack' as const, label: 'Snacks' }];

let read: ReturnType<typeof vi.fn>;
let stopTrack: ReturnType<typeof vi.fn>;
let getUserMedia: ReturnType<typeof vi.fn>;

beforeEach(() => {
  // jsdom does not implement native modal dialogs or media playback.
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  read = vi.fn(async () => null);
  vi.mocked(createBarcodeReader).mockResolvedValue(read as never);
  stopTrack = vi.fn();
  getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] }));
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia } }));
});

function open(props: Partial<Parameters<typeof BarcodeScanner>[0]> = {}) {
  const handlers = { onAdd: vi.fn(async () => {}), onClose: vi.fn(), onSearch: vi.fn() };
  const view = render(<BarcodeScanner meal="breakfast" meals={meals} addLabel="Add to today" {...handlers} {...props} />);
  return { ...handlers, ...view };
}

async function scan(props?: Parameters<typeof open>[0]) {
  read.mockResolvedValueOnce(CODE);
  const handlers = open(props);
  const sheet = within(await screen.findByRole('dialog', { name: 'Product found' }, { timeout: 4000 }));
  return { ...handlers, sheet };
}

describe('scanning', () => {
  it('reads the back camera and looks the barcode up once', async () => {
    const fetchMock = mockFetch(200, { food: bar });
    await scan();
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({
      video: expect.objectContaining({ facingMode: 'environment' }), audio: false,
    }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(`/api/foods/barcode/${CODE}`, expect.anything());
    expect(screen.getByText('Barcode found')).toBeInTheDocument();
  });

  it('turns the camera off when closed, also under StrictMode', async () => {
    const view = render(<StrictMode><BarcodeScanner meal="snack" meals={meals} addLabel="Add" onAdd={vi.fn()} onClose={vi.fn()} onSearch={vi.fn()} /></StrictMode>);
    await screen.findByText('Point your camera at the barcode');
    view.unmount();
    await waitFor(() => expect(stopTrack).toHaveBeenCalledTimes(getUserMedia.mock.calls.length));
  });

  it('explains a blocked camera and still accepts a typed barcode', async () => {
    getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    const fetchMock = mockFetch(200, { food: bar });
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent(/camera access is blocked/i);
    fireEvent.change(screen.getByLabelText(/barcode number/i), { target: { value: CODE } });
    fireEvent.click(screen.getByRole('button', { name: 'Look up' }));
    expect(await screen.findByRole('dialog', { name: 'Product found' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(`/api/foods/barcode/${CODE}`, expect.anything());
  });

  it('explains a browser without camera support', async () => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { mediaDevices: undefined }));
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent(/camera/i);
  });
});

describe('product sheet', () => {
  it('shows serving macros, score and only the negative tags', async () => {
    mockFetch(200, { food: bar });
    const { sheet } = await scan();
    expect(sheet.getByText('Protein bar')).toBeInTheDocument();
    expect(sheet.getByText('per bar (60 g) · 215 kcal · P 20 g · C 16 g · F 6 g')).toBeInTheDocument();
    expect(sheet.getByLabelText('Longevity score 50')).toBeInTheDocument();
    expect(sheet.getByText('⚠ processed · added sugars')).toBeInTheDocument();
  });

  it('shows no warning without negative tags', async () => {
    mockFetch(200, { food: { ...bar, tags: [{ label: 'fiber', kind: 'positive' }] } });
    const { sheet } = await scan();
    expect(sheet.queryByText(/⚠/)).not.toBeInTheDocument();
  });

  it('logs the picked number of bars to the picked meal', async () => {
    mockFetch(200, { food: bar });
    const { sheet, onAdd } = await scan();
    expect(sheet.getByLabelText('Bars')).toHaveValue(1);
    fireEvent.click(sheet.getByRole('button', { name: 'More' }));
    expect(sheet.getByLabelText('Calories')).toHaveTextContent('430');
    fireEvent.change(sheet.getByLabelText('Bars'), { target: { value: '1.5' } });
    expect(sheet.getByLabelText('Calories')).toHaveTextContent('323');
    fireEvent.change(sheet.getByLabelText('Meal'), { target: { value: 'snack' } });
    await act(async () => fireEvent.click(sheet.getByRole('button', { name: 'Add to today' })));
    expect(onAdd).toHaveBeenCalledWith({ mealType: 'snack', foodId: 7, grams: 90 });
  });

  it('asks for grams when the serving is unknown', async () => {
    mockFetch(200, { food: { ...bar, servingG: undefined, servingUnit: undefined } });
    const { sheet, onAdd } = await scan();
    expect(sheet.getByText(/^per 100 g · 358 kcal/)).toBeInTheDocument();
    expect(sheet.getByLabelText('Grams')).toHaveValue(100);
    await act(async () => fireEvent.click(sheet.getByRole('button', { name: 'Add to today' })));
    expect(onAdd).toHaveBeenCalledWith({ mealType: 'breakfast', foodId: 7, grams: 100 });
  });

  it('refuses portions the server would reject', async () => {
    mockFetch(200, { food: bar });
    const { sheet } = await scan();
    for (const value of ['', '0', '-1', '34']) {
      fireEvent.change(sheet.getByLabelText('Bars'), { target: { value } });
      expect(sheet.getByRole('button', { name: 'Add to today' })).toBeDisabled();
    }
  });

  it('keeps the sheet open with the reason when adding fails', async () => {
    mockFetch(200, { food: bar });
    const { sheet } = await scan({ onAdd: vi.fn(async () => { throw new Error('offline'); }) });
    fireEvent.click(sheet.getByRole('button', { name: 'Add to today' }));
    expect(await sheet.findByRole('alert')).toHaveTextContent('Could not reach the server');
    expect(sheet.getByRole('button', { name: 'Add to today' })).toBeEnabled();
  });

  it('saves the product to Favorites', async () => {
    const fetchMock = mockFetch(200, { food: bar });
    const { sheet } = await scan();
    fireEvent.click(sheet.getByRole('button', { name: 'Save to favorites', pressed: false }));
    expect(await sheet.findByRole('button', { name: 'Save to favorites', pressed: true })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/favorites/foods/7', expect.objectContaining({ method: 'PUT' }));
  });

  it('scans the next product, not the one still in front of the camera', async () => {
    const fetchMock = mockFetch(200, { food: bar });
    read.mockResolvedValue(CODE);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Scan again' }, { timeout: 4000 }));
    const before = read.mock.calls.length;
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(before + 2));
    expect(screen.queryByRole('dialog', { name: 'Product found' })).not.toBeInTheDocument();

    read.mockResolvedValue('5449000000996');
    expect(await screen.findByRole('dialog', { name: 'Product found' }, { timeout: 4000 })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/foods/barcode/5449000000996', expect.anything());
  });

  it('reads the same product again after it left the picture', async () => {
    mockFetch(200, { food: bar });
    const { sheet } = await scan(); // later frames are empty
    fireEvent.click(sheet.getByRole('button', { name: 'Scan again' }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 1200)));
    read.mockResolvedValue(CODE);
    expect(await screen.findByRole('dialog', { name: 'Product found' }, { timeout: 4000 })).toBeInTheDocument();
  });
});

describe('failed lookups', () => {
  it('offers manual search for an unknown barcode', async () => {
    mockFetch(404, { error: { code: 'product_not_found', message: 'This barcode is not in Open Food Facts yet.' } });
    read.mockResolvedValueOnce(CODE);
    const { onSearch } = open();
    const sheet = within(await screen.findByRole('dialog', { name: 'Product not found' }));
    expect(sheet.getByText('This barcode is not in Open Food Facts yet.')).toBeInTheDocument();
    fireEvent.click(sheet.getByRole('button', { name: 'Search by name' }));
    expect(onSearch).toHaveBeenCalled();
  });

  it('retries the same barcode after an outage', async () => {
    mockFetch(502, { error: { code: 'barcode_lookup_failed', message: 'Could not reach Open Food Facts.' } });
    read.mockResolvedValueOnce(CODE);
    open();
    const sheet = within(await screen.findByRole('dialog', { name: 'Lookup failed' }));
    mockFetch(200, { food: bar });
    fireEvent.click(sheet.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('dialog', { name: 'Product found' })).toBeInTheDocument();
  });
});
