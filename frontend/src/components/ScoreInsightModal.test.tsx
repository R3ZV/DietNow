import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import type { FoodScore } from '../api/foodScores';
import { mockFetch } from '../test/helpers';
import { SCORE_COMPONENTS_MAX, ScoreInsightModal } from './ScoreInsightModal';

const curated: FoodScore = {
  foodId: 7,
  name: 'Lentils, boiled',
  score: 92,
  tier: 'green',
  source: 'curated',
  key: 'lentils',
  components: [
    { label: 'Fiber', points: 48 },
    { label: 'Plant protein', points: 26 },
    { label: 'Minimally processed', points: 18 },
  ],
  tags: [],
  note: 'Legumes are linked to longer lifespans.',
  comparison: { key: 'chips', name: 'Potato chips, fried', score: 12, tier: 'red' },
};

const estimated: FoodScore = {
  ...curated,
  source: 'estimated',
  key: undefined,
  note: '',
  comparison: null,
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Score rows only: tags are empty in every fixture, so the dialog holds a single list. */
function scoreRows() {
  return within(screen.getByRole('list')).getAllByRole('listitem');
}

describe('ScoreInsightModal', () => {
  beforeAll(() => {
    // jsdom does not implement native modal dialogs.
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders a curated breakdown with signed rows, note and comparison', async () => {
    const fetchMock = mockFetch(200, curated);
    render(<ScoreInsightModal foodId={7} onClose={vi.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Lentils, boiled' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/foods/7/score', expect.anything());
    expect(screen.getByLabelText('Longevity score 92')).toHaveTextContent('92');
    const rows = scoreRows();
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.textContent)).toEqual(['Fiber+48', 'Plant protein+26', 'Minimally processed+18']);
    expect(screen.getByText('Legumes are linked to longer lifespans.')).toBeInTheDocument();
    expect(screen.getByText('vs. Potato chips, fried')).toBeInTheDocument();
    expect(screen.getByLabelText('Longevity score 12')).toHaveTextContent('12');
    expect(screen.queryByText('Estimated')).not.toBeInTheDocument();
  });

  it('renders an estimated score without a comparison, and a baseline-only breakdown as one row', async () => {
    mockFetch(200, estimated);
    const first = render(<ScoreInsightModal foodId={7} onClose={vi.fn()} />);

    expect(await screen.findByText('Estimated')).toBeInTheDocument();
    expect(screen.queryByText(/^vs\./)).not.toBeInTheDocument();
    first.unmount();

    const baseline: FoodScore = { ...estimated, score: 50, tier: 'yellow', components: [{ label: 'Baseline', points: 50 }] };
    mockFetch(200, baseline);
    render(<ScoreInsightModal foodId={7} onClose={vi.fn()} />);

    expect(await screen.findByLabelText('Longevity score 50')).toBeInTheDocument();
    const rows = scoreRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('Baseline+50');
  });

  it(`caps the breakdown at ${SCORE_COMPONENTS_MAX} rows`, async () => {
    const components = [{ label: 'Baseline', points: 50 }];
    for (let i = 1; i <= 8; i += 1) components.push({ label: `Factor ${i}`, points: 5 });
    expect(components).toHaveLength(SCORE_COMPONENTS_MAX + 1);
    mockFetch(200, { ...estimated, score: 90, components });
    render(<ScoreInsightModal foodId={7} onClose={vi.fn()} />);

    await screen.findByText('Estimated');
    expect(scoreRows()).toHaveLength(SCORE_COMPONENTS_MAX);
    expect(screen.queryByText('Factor 8')).not.toBeInTheDocument();
  });

  it('shows a terminal message without Retry when the food has no score', async () => {
    mockFetch(404, { error: { code: 'food_not_found', message: 'food not found' } });
    render(<ScoreInsightModal foodId={7} onClose={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Score unavailable for this food.');
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('retries a failed load and then shows the breakdown', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(500, { error: { code: 'internal', message: 'Something broke.' } }))
      .mockResolvedValueOnce(json(200, curated));
    vi.stubGlobal('fetch', fetchMock);
    render(<ScoreInsightModal foodId={7} onClose={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Lentils, boiled' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('aborts the pending request on unmount without updating state', async () => {
    const errorSpy = vi.spyOn(console, 'error');
    // Like real fetch: a pending request rejects with AbortError once its signal aborts.
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    vi.stubGlobal('fetch', fetchMock);
    const view = render(<ScoreInsightModal foodId={7} onClose={vi.fn()} />);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const signal = fetchMock.mock.calls[0][1]?.signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);
    view.unmount();
    await act(async () => { await Promise.resolve(); });

    expect(signal?.aborted).toBe(true);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('closes once per ✕, Esc or backdrop click, but not on a click inside the sheet', async () => {
    mockFetch(200, curated);
    const onClose = vi.fn();
    render(<ScoreInsightModal foodId={7} onClose={onClose} />);
    await screen.findByRole('heading', { name: 'Lentils, boiled' });
    const dialog = screen.getByRole('dialog');

    fireEvent.click(screen.getByText('Legumes are linked to longer lifespans.'));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    const cancel = new Event('cancel', { cancelable: true });
    fireEvent(dialog, cancel);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(cancel.defaultPrevented).toBe(true);

    fireEvent.click(dialog);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('ignores a response for a different food', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockFetch(200, { ...curated, foodId: 8 });
    render(<ScoreInsightModal foodId={7} onClose={vi.fn()} />);

    await waitFor(() => expect(errorSpy).toHaveBeenCalled());
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Longevity score' })).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
});
