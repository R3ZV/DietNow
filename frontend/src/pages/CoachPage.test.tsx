import { fireEvent, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { renderPage } from '../test/helpers';
import { CoachPage } from './CoachPage';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The Coach's NDJSON answer, in 7-byte chunks so lines and letters split across reads. */
const events = (...lines: unknown[]) => {
  const bytes = new TextEncoder().encode(lines.map((line) => JSON.stringify(line) + '\n').join(''));
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
      controller.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
};

/** A whole answer: its text in pieces, then the saved message (with `saved` fields). */
const streamed = (pieces: string[], saved: object = {}) =>
  events(...pieces.map((text) => ({ text })),
    { done: { id: 99, role: 'assistant', content: pieces.join(''), createdAt: '', ...saved } });

const recipe = {
  name: 'Oat and chicken bowl', mealType: 'dinner', minutes: 15,
  ingredients: [{ foodId: 1, name: 'Rolled Oats', grams: 80 }, { foodId: 3, name: 'Chicken Breast, cooked', grams: 150 }],
  steps: ['Cook the oats.', 'Slice the chicken on top.'],
  total: { caloriesKcal: 558.7, proteinG: 59.5, carbsG: 53, fatG: 10.9 },
};

/** Answers GET /api/coach/messages with `history` and every question with `answer()`. */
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
    ], () => streamed([]));
    renderPage('/chat', <CoachPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Coach' })).toBeInTheDocument();
    expect(await screen.findByText('Grilled salmon with rice.')).toBeInTheDocument();
    expect(screen.getByText('Dinner idea?')).toBeInTheDocument();
  });

  it('sends a question and shows the answer as it streams in', async () => {
    const fetchMock = mockCoach([], () => streamed(['You have ', '910 kcal left.']));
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
    const fetchMock = mockCoach([], () => streamed(['Try eggs and cottage cheese.']));
    renderPage('/chat', <CoachPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'High-protein breakfast' }));

    expect(await screen.findByText('Try eggs and cottage cheese.')).toBeInTheDocument();
    expect(posted(fetchMock)).toEqual([{ message: 'Suggest a high-protein breakfast that fits my day.' }]);
  });

  it('shows answers without markdown bold markers, even when split across pieces', async () => {
    mockCoach([{ id: 1, role: 'assistant', content: '1. **Healthy Fats**: olive oil.', createdAt: '' }],
      () => streamed(['2. **Pro', 'tein*', '*: chicken.']));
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

  it('drops an answer that fails midway and gives the question back', async () => {
    mockCoach([], () => events({ text: 'Let me check ă' }, { error: 'the Coach could not finish, try again' }));
    renderPage('/chat', <CoachPage />);

    const input = await screen.findByRole('textbox', { name: 'Message the Coach' });
    fireEvent.change(input, { target: { value: 'Dinner?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('the Coach could not finish, try again');
    expect(input).toHaveValue('Dinner?');
    expect(screen.queryByText(/Let me check/)).not.toBeInTheDocument();
  });

  it('shows the recipe cards of the conversation (US-16, issue #79)', async () => {
    mockCoach([
      { id: 1, role: 'user', content: 'Dinner idea?', createdAt: '' },
      { id: 2, role: 'assistant', content: 'A filling dinner.', recipe, savedAt: null, createdAt: '' },
    ], () => streamed([]));
    renderPage('/chat', <CoachPage />);

    const card = await screen.findByRole('article', { name: 'Oat and chicken bowl' });
    expect(card).toHaveTextContent('559 kcal · P 60 g · F 11 g · C 53 g · 2 steps, 15 min');
    expect(screen.getByText('A filling dinner.')).toBeInTheDocument();
  });

  it('shows a recipe card that comes with a streamed answer', async () => {
    mockCoach([], () => streamed(['Here you go.'], { recipe, savedAt: null }));
    renderPage('/chat', <CoachPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Recipe from my fridge' }));

    expect(await screen.findByRole('article', { name: 'Oat and chicken bowl' })).toBeInTheDocument();
    expect(screen.getByText('Here you go.')).toBeInTheDocument();
  });

  it('does not send an empty question', async () => {
    const fetchMock = mockCoach([], () => streamed(['x']));
    renderPage('/chat', <CoachPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Send' }));

    await waitFor(() => expect(posted(fetchMock)).toEqual([]));
  });

  it('starts a new chat after the user confirms', async () => {
    const fetchMock = mockCoach([
      { id: 1, role: 'user', content: 'Dinner idea?', createdAt: '' },
      { id: 2, role: 'assistant', content: 'Grilled salmon with rice.', createdAt: '' },
    ], () => streamed([]));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderPage('/chat', <CoachPage />);
    const deletes = () => fetchMock.mock.calls.filter(([url, init]) => url === '/api/coach/messages' && init?.method === 'DELETE');

    fireEvent.click(await screen.findByRole('button', { name: 'New chat' }));
    expect(screen.getByText('Grilled salmon with rice.')).toBeInTheDocument(); // cancelled
    expect(deletes()).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    await waitFor(() => expect(screen.queryByText('Grilled salmon with rice.')).not.toBeInTheDocument());
    expect(deletes()).toHaveLength(1);
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining('saved recipes stay in Favorites'));
    expect(screen.queryByRole('button', { name: 'New chat' })).not.toBeInTheDocument(); // nothing to clear
  });

  it('goes to the login screen without a session', async () => {
    mockCoach([], () => streamed([]), 401);
    renderPage('/chat', <CoachPage />);

    expect(await screen.findByTestId('current-path')).toHaveTextContent('/login');
  });
});
