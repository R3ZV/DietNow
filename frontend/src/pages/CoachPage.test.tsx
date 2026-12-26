import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { vi } from 'vitest';
import { renderPage } from '../test/helpers';
import { balancedDay, healthspanReport, refinedCarbsDay } from '../test/healthspanFixtures';
import { mockHealthspanFetch } from '../test/healthspanFetch';
import { CoachPage } from './CoachPage';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Event = [name: string, data: unknown];

/** One server-sent event, as the backend writes it. */
const sse = ([name, data]: Event) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

/** The Coach's answer as server-sent events, in 7-byte chunks so events and letters split across reads. */
const events = (...list: Event[]) => {
  const bytes = new TextEncoder().encode(list.map(sse).join(''));
  return new Response(new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
      controller.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
};

/** A whole answer: its text in pieces, then the saved message (with `saved` fields). */
const streamed = (pieces: string[], saved: object = {}) =>
  events(...pieces.map((text): Event => ['text', { text }]),
    ['done', { id: 99, role: 'assistant', content: pieces.join(''), createdAt: '', ...saved }]);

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
    mockCoach([], () => events(['text', { text: 'Let me check ă' }], ['error', { error: 'the Coach could not finish, try again' }]));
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

    fireEvent.click(await screen.findByRole('button', { name: 'High-protein breakfast' }));

    expect(await screen.findByRole('article', { name: 'Oat and chicken bowl' })).toBeInTheDocument();
    expect(screen.getByText('Here you go.')).toBeInTheDocument();
  });

  it('shows each tool call while it runs, then folds them into one line', async () => {
    let server!: ReadableStreamDefaultController<Uint8Array>;
    const send = (...list: Event[]) => server.enqueue(new TextEncoder().encode(list.map(sse).join('')));
    mockCoach([], () => new Response(new ReadableStream({ start: (c) => { server = c; } }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    renderPage('/chat', <CoachPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'High-protein breakfast' }));

    send(['tool', { id: 'c1', name: 'search_foods', input: 'chicken breast', done: false, ok: false }]);
    const search = await screen.findByRole('listitem');
    expect(search).toHaveTextContent('Searching chicken breast');

    send(['tool', { id: 'c1', name: 'search_foods', input: 'chicken breast', done: true, ok: true, result: '5 foods' }],
      ['tool', { id: 'c2', name: 'show_recipe', input: 'Lemon chicken', done: false, ok: false }]);
    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2));
    const [found, building] = screen.getAllByRole('listitem');
    expect(found).toHaveTextContent('Searched chicken breast 5 foods');
    expect(building).toHaveTextContent('Making the recipe card Lemon chicken');

    send(['tool', { id: 'c2', name: 'show_recipe', input: 'Lemon chicken', done: true, ok: true, result: '572 kcal' }],
      ['text', { text: 'A light dinner.' }],
      ['done', { id: 99, role: 'assistant', content: 'A light dinner.', createdAt: '', recipe, savedAt: null }]);
    server.close();

    const summary = await screen.findByText('1 food search · recipe card');
    expect(summary.closest('details')).not.toHaveAttribute('open'); // folded once the answer is in
    expect(screen.getAllByRole('listitem')[1]).toHaveTextContent('Recipe card Lemon chicken 572 kcal');
    expect(screen.getByText('A light dinner.')).toBeInTheDocument();
  });

  it('opens the fridge form from its chip without asking (US-17)', async () => {
    const fetchMock = mockCoach([], () => streamed(['x']));
    renderPage('/chat', <CoachPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Recipe from my fridge' }));

    expect(screen.getByRole('form', { name: 'Cook from my fridge' })).toBeInTheDocument();
    expect(posted(fetchMock)).toEqual([]);
  });

  it('asks for a recipe from the foods entered (US-17)', async () => {
    const message = 'I have eggs, cottage cheese, spinach, and whole-wheat toast. Give me a breakfast recipe.';
    const fridgeRecipe = {
      name: 'Spinach cottage cheese scramble on toast', mealType: 'breakfast', minutes: 12,
      ingredients: [{ foodId: 101, name: 'Egg, whole, raw', grams: 100 }, { foodId: 4, name: 'Extra Virgin Olive Oil', grams: 5, pantry: true }],
      steps: ['Scramble the eggs in the oil.'],
      total: { caloriesKcal: 187.2, proteinG: 12.6, carbsG: 0.7, fatG: 14.5 },
      onHand: ['eggs', 'cottage cheese', 'spinach', 'whole-wheat toast'],
    };
    const fetchMock = mockCoach([], () => streamed(['A protein-rich breakfast.'], { recipe: fridgeRecipe, savedAt: null }));
    renderPage('/chat', <CoachPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Recipe from my fridge' }));
    const food = screen.getByRole('textbox', { name: 'Food you have' });
    for (const text of ['eggs, cottage cheese', 'spinach', 'whole-wheat toast']) {
      fireEvent.change(food, { target: { value: text } });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    }
    fireEvent.change(screen.getByRole('combobox', { name: 'Meal' }), { target: { value: 'breakfast' } });
    fireEvent.click(screen.getByRole('button', { name: 'Get a recipe' }));

    const card = await screen.findByRole('article', { name: fridgeRecipe.name });
    expect(card).toHaveTextContent('Uses what you have: eggs, cottage cheese, spinach, whole-wheat toast');
    expect(posted(fetchMock)).toEqual([{ message }]);
    expect(screen.queryByRole('form', { name: 'Cook from my fridge' })).not.toBeInTheDocument();
  });

  it('does not send an empty question', async () => {
    const fetchMock = mockCoach([], () => streamed(['x']));
    renderPage('/chat', <CoachPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'Send' }));

    await waitFor(() => expect(posted(fetchMock)).toEqual([]));
  });

  it('starts a new chat in one tap, without asking', async () => {
    const fetchMock = mockCoach([
      { id: 1, role: 'user', content: 'Dinner idea?', createdAt: '' },
      { id: 2, role: 'assistant', content: 'Grilled salmon with rice.', createdAt: '' },
    ], () => streamed([]));
    const confirm = vi.spyOn(window, 'confirm');
    renderPage('/chat', <CoachPage />);

    fireEvent.click(await screen.findByRole('button', { name: 'New chat' }));

    await waitFor(() => expect(screen.queryByText('Grilled salmon with rice.')).not.toBeInTheDocument());
    expect(fetchMock.mock.calls.filter(([url, init]) => url === '/api/coach/messages' && init?.method === 'DELETE')).toHaveLength(1);
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'New chat' })).not.toBeInTheDocument(); // nothing to clear
  });

  it('goes to the login screen without a session', async () => {
    mockCoach([], () => streamed([]), 401);
    renderPage('/chat', <CoachPage />);

    expect(await screen.findByTestId('current-path')).toHaveTextContent('/login');
  });
});

const ask = () => fireEvent.click(screen.getByRole('button', { name: '📊 What am I missing?' }));

describe('coach gap analysis prompt (US-21)', () => {
  it('names the missing compounds on a refined-carbs day', async () => {
    const fetchMock = mockHealthspanFetch(refinedCarbsDay());
    renderPage('/chat', <CoachPage />);

    ask();
    const missing = within(await screen.findByRole('list', { name: 'Missing nutrients' }));
    expect(fetchMock).toHaveBeenCalledWith('/api/healthspan', expect.anything());
    expect(screen.getByText('What am I missing?')).toBeInTheDocument();
    for (const name of ['Fiber', 'Omega-3', 'Vitamin D', 'Magnesium']) {
      expect(missing.getByText(name)).toBeInTheDocument();
    }
    expect(screen.getByText(/Health-span compliance today/)).toHaveTextContent('(low)');
    expect(missing.getByText('Try: lentils, oats')).toBeInTheDocument();
  });

  it('confirms high compliance on a balanced day', async () => {
    mockHealthspanFetch(balancedDay());
    renderPage('/chat', <CoachPage />);

    ask();
    const summary = await screen.findByText(/Health-span compliance today/);
    expect(summary).toHaveTextContent('/100 (high)');
    expect(screen.getByText(/Almost there: Fiber \(73%\)/)).toBeInTheDocument();
  });

  it('asks the user to log food first on an empty day', async () => {
    mockHealthspanFetch(healthspanReport({}));
    renderPage('/chat', <CoachPage />);

    ask();
    expect(await screen.findByText(/haven't logged any food today/)).toBeInTheDocument();
  });

  it('warns when a limit nutrient is over', async () => {
    mockHealthspanFetch(healthspanReport({ fiber: 30, omega3: 2, vitaminD: 700, magnesium: 400, potassium: 3400, sodium: 3100 }));
    renderPage('/chat', <CoachPage />);

    ask();
    expect(await screen.findByText(/Sodium is over the daily limit/)).toBeInTheDocument();
    expect(screen.getByText(/Great job/)).toBeInTheDocument();
  });
});

describe('recipes for my gaps (US-22)', () => {
  const gapChip = () => screen.getByRole('button', { name: '🌿 Recipes for my gaps' });
  const answer = {
    messages: [
      { id: 10, role: 'user', content: 'Suggest recipes for my gaps.', createdAt: '' },
      { id: 11, role: 'assistant', content: 'You have 910 kcal left.', recipe: { ...recipe, name: 'Salmon bowl', longevityScore: 88 }, savedAt: null, createdAt: '' },
      { id: 12, role: 'assistant', content: 'Berries close Polyphenols.', recipe: { ...recipe, name: 'Berry oats', longevityScore: 91 }, savedAt: null, createdAt: '' },
    ],
  };

  it('shows the suggested cards in the chat, each with its score', async () => {
    const fetchMock = mockCoach([], () => json(201, answer));
    renderPage('/chat', <CoachPage />);
    await screen.findByText(/Ask about meals/);
    fireEvent.click(gapChip());

    expect(within(await screen.findByRole('article', { name: 'Salmon bowl' })).getByLabelText('Longevity score 88 — show breakdown')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Berry oats' })).toBeInTheDocument();
    expect(screen.getAllByText('Suggest recipes for my gaps.')).toHaveLength(1);
    expect(screen.queryByRole('status', { name: 'Coach is typing' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url, init]) => url === '/api/coach/gap-recipes' && init?.method === 'POST')).toHaveLength(1);
  });

  it('says what to do first when nothing is logged', async () => {
    mockCoach([], () => json(409, { error: { code: 'nothing_logged', message: 'log a meal first' } }));
    renderPage('/chat', <CoachPage />);
    await screen.findByText(/Ask about meals/);
    fireEvent.click(gapChip());

    expect(await screen.findByRole('alert')).toHaveTextContent('log a meal first');
    expect(screen.queryByText('Suggest recipes for my gaps.')).not.toBeInTheDocument();
  });

  it('keeps the gap analysis above the recipes asked for after it', async () => {
    const report = refinedCarbsDay();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth/me') return json(401, { error: { code: 'unauthorized' } });
      if (url === '/api/healthspan') return json(200, report);
      return init?.method === 'POST' ? json(201, answer) : json(200, { messages: [] });
    }));
    renderPage('/chat', <CoachPage />);
    await screen.findByText(/Ask about meals/);
    ask();
    const analysis = await screen.findByText(/Health-span compliance today/);
    fireEvent.click(gapChip());
    const card = await screen.findByRole('article', { name: 'Salmon bowl' });
    expect(analysis.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
