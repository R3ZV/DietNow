const storageKey = (userId?: number) => `dietnow.dashboard.metrics.${userId ?? 'guest'}`;

export function loadDashboardMetrics(userId: number | undefined, fallback: string[]): string[] {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.every((key) => typeof key === 'string')) return parsed;
  } catch {
    return fallback;
  }
  return fallback;
}

export function saveDashboardMetrics(userId: number | undefined, keys: string[]) {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(keys));
  } catch {
    return;
  }
}
