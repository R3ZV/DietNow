/**
 * Minimal typed client for the DietNow API.
 *
 * All endpoints live under /api (same origin; the Vite dev server proxies it to
 * the Go server). Errors follow the envelope documented in docs/ARCHITECTURE.md:
 *   { "error": { "code": "not_found", "message": "..." } }
 */

export const API_BASE = '/api';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;

  constructor(status: number, code: string, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

/** The text to show a user for a failed API call: the server's message, or a network hint. */
export function errorMessage(err: unknown) {
  return err instanceof ApiError ? err.message : 'Could not reach the server. Try again.';
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...init?.headers },
  });

  if (!res.ok) throw await toApiError(res);
  return (await res.json().catch(() => null)) as T;
}

/** Reads the error envelope of a failed response into an ApiError. */
export async function toApiError(res: Response) {
  const body: unknown = await res.json().catch(() => null);
  const err = (body as { error?: { code?: string; message?: string; fields?: Record<string, string> } } | null)?.error;
  return new ApiError(res.status, err?.code ?? 'http_error', err?.message ?? res.statusText, err?.fields);
}

export interface HealthResponse {
  status: 'ok';
  service: string;
  version: string;
  time: string;
}

export const getHealth = () => apiFetch<HealthResponse>('/health');
