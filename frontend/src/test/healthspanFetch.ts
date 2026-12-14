import { vi } from 'vitest';

export function mockHealthspanFetch(report: unknown) {
  const fetchMock = vi.fn(async (url: string) => {
    const unauthorized = url === '/api/auth/me';
    return new Response(JSON.stringify(unauthorized ? { error: { code: 'unauthorized' } } : report), {
      status: unauthorized ? 401 : 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}
