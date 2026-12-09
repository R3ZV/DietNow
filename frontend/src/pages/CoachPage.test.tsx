import { fireEvent, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { renderPage } from '../test/helpers';
import { CoachPage } from './CoachPage';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A plain-text answer that arrives in pieces, like the streamed Coach reply. */
const streamed = (...pieces: string[]) =>
  new Response(new ReadableStream({
    start(controller) {
      for (const piece of pieces) controller.enqueue(new TextEncoder().encode(piece));
      controller.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

/** Answers GET /api/coach/messages with `history` and every POST with `answer()`. */
function mockCoach(history: unknown[], answer: () => Response, historyStatus = 200) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/auth/me') return json(401, { error: { code: 'unauthorized' } });
    if (init?.method === 'POST') return answer();
    return historyStatus === 200 ? json(200, { messages: history }) : json(historyStatus, { error: { code: 'unauthorized' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const posted = (fetchMock: ReturnType<typeof mockCoach>) =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => JSON.parse(String(init?.body)));

describe('Coach screen (US-14, issue #75)', () => {
  it('loads the saved conversation', async () => {
    mockCoach([
      { id: 1, role: 'user', content: 'Dinner idea?', createdAt: '' },
      { id: 2, role: 'assistant', content: 'Grilled salmon with rice.', createdAt: '' },
    ], () => streamed());
    renderPage('/chat', <CoachPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Coach' })).toBeInTheDocument();
    expect(await screen.findByText('Grilled salmon with rice.')).toBeInTheDocument();
    expect(screen.getByText('Dinner idea?')).toBeInTheDocument();
  });

  it('sends a question and shows the answer as it streams in', async () => {
    const fetchMock = mockCoach([], () => streamed('You have ', '910 kcal left.'));
    renderPage('/chat', <CoachPage />);

    const input = await screen.findByRole('textbox', { name: 'Message the Coach' });
    fireEvent.change(input, { target: { value: 'What can I cook tonight?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(screen.getByText('What can I cook tonight?')).toBeInTheDocument();
    expect(await screen.findByText('You have 910 kcal left.')).toBeInTheDocument();
    expect(input).toHaveValue('');
    expect(posted(fetchMock)).toEqual([{ message: 'What can I cook tonight?' }]);
  });

  it('sends a quick prompt when its chip is tapped', async () => {
    const fetchMock = mockCoach([], () => streamed('Try eggs and cottage cheese.'));
    renderPage('/chat', <CoachPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'High-protein breakfast' }));

    expect(await screen.findByText('Try eggs and cottage cheese.')).toBeInTheDocument();
    expect(posted(fetchMock)).toEqual([{ message: 'Suggest a high-protein breakfast that fits my day.' }]);
  });

  it('shows answers without markdown bold markers, even when split across pieces', async () => {
    mockCoach([{ id: 1, role: 'assistant', content: '1. **Healthy Fats**: olive oil.', createdAt: '' }],
      () => streamed('2. **Pro', 'tein*', '*: chicken.'));
    renderPage('/chat', <CoachPage />);

    expect(await screen.findByText('1. Healthy Fats: olive oil.')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Message the Coach' }), { target: { value: 'What am I missing?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('2. Protein: chicken.')).toBeInTheDocument();
  });

  it('shows a refused question and gives it back in the input', async () => {
    mockCoach([], () => json(429, { error: { code: 'coach_limit', message: 'the Coach answers 50 questions per 24 hours' } }));
    renderPage('/chat', <CoachPage />);

    const input = await screen.findByRole('textbox', { name: 'Message the Coach' });
    fireEvent.change(input, { target: { value: 'One more?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('the Coach answers 50 questions per 24 hours');
    expect(input).toHaveValue('One more?');
    expect(screen.queryByText('One more?', { selector: '.msg' })).not.toBeInTheDocument();
  });

  it('does not send an empty question', async () => {
    const fetchMock = mockCoach([], () => streamed('x'));
    renderPage('/chat', <CoachPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Send' }));

    await waitFor(() => expect(posted(fetchMock)).toEqual([]));
  });

  it('goes to the login screen without a session', async () => {
    mockCoach([], () => streamed(), 401);
    renderPage('/chat', <CoachPage />);

    expect(await screen.findByTestId('current-path')).toHaveTextContent('/login');
  });
});
