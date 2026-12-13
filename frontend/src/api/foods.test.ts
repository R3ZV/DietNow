import { mockFetch } from '../test/helpers';
import { searchFoods } from './foods';

describe('searchFoods URL (#62)', () => {
  it('sends only the query with default filters', async () => {
    const fetchMock = mockFetch(200, { foods: [] });

    await searchFoods('Chicken breast');

    expect(fetchMock).toHaveBeenCalledWith('/api/foods?q=Chicken%20breast', expect.anything());
  });

  it('adds sort, tags in canonical order and maxKcal', async () => {
    const fetchMock = mockFetch(200, { foods: [] });

    await searchFoods('Chicken breast', { sort: 'calories', tags: ['vegetarian', 'high-protein'], maxKcal: 400 });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/foods?q=Chicken%20breast&sort=calories&tags=high-protein,vegetarian&maxKcal=400',
      expect.anything(),
    );
  });
});
