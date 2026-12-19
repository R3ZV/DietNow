import { mockFetch } from '../test/helpers';
import { ApiError } from './client';
import { getFoodScore, getFoodScores, scoreMeal, scoreTier } from './foodScores';

describe('food scores API', () => {
  it.each([
    [100, 'green'], [70, 'green'], [69, 'yellow'], [40, 'yellow'], [39, 'red'], [0, 'red'],
  ] as const)('scoreTier(%d) is %s', (score, tier) => {
    expect(scoreTier(score)).toBe(tier);
  });

  it('loads one food score', async () => {
    const fetchMock = mockFetch(200, { foodId: 12, score: 92 });

    expect(await getFoodScore(12)).toEqual({ foodId: 12, score: 92 });
    expect(fetchMock).toHaveBeenCalledWith('/api/foods/12/score', expect.anything());
  });

  it('forwards an AbortSignal to fetch', async () => {
    const fetchMock = mockFetch(200, { foodId: 12, score: 92 });
    const controller = new AbortController();

    expect(await getFoodScore(12, controller.signal)).toEqual({ foodId: 12, score: 92 });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/foods/12/score',
      expect.objectContaining({ signal: controller.signal }),
    );
  });

  it('loads a batch of scores and returns the list', async () => {
    const scores = [{ foodId: 3, score: 88, tier: 'green', source: 'curated', tags: [] }];
    const fetchMock = mockFetch(200, { scores });

    expect(await getFoodScores([3, 4])).toEqual(scores);
    expect(fetchMock).toHaveBeenCalledWith('/api/food-scores?ids=3,4', expect.anything());
  });

  it('does not call the server for an empty batch', async () => {
    const fetchMock = mockFetch(200, { scores: [] });

    expect(await getFoodScores([])).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the meal items as JSON', async () => {
    const fetchMock = mockFetch(200, { score: 78 });
    const items = [{ foodId: 3, grams: 150 }];

    expect(await scoreMeal(items)).toEqual({ score: 78 });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/meal-scores',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ items }),
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
      }),
    );
  });

  it('turns an error envelope into an ApiError', async () => {
    mockFetch(404, { error: { code: 'food_not_found', message: 'food not found' } });

    const attempt = getFoodScore(99);

    await expect(attempt).rejects.toBeInstanceOf(ApiError);
    await expect(attempt).rejects.toThrow('food not found');
  });
});
