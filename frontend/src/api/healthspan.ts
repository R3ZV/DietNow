import { apiFetch } from './client';

export type MetricStatus = 'met' | 'near' | 'low' | 'ok' | 'high';

export interface HealthMetric {
  key: string;
  label: string;
  unit: string;
  kind: 'target' | 'limit';
  consumed: number;
  target: number;
  percent: number;
  status: MetricStatus;
  blurb: string;
  research: string;
  foods: string[];
}

export interface WeeklyMetric {
  key: string;
  label: string;
  unit: string;
  kind: 'target' | 'limit';
  averageDaily: number;
  target: number;
  averagePercent: number;
  status: MetricStatus | '';
  note: string;
}

export interface Healthspan {
  date: string;
  foodsLogged: number;
  defaultDashboard: string[];
  metrics: HealthMetric[];
  gaps: string[];
  compliance: { score: number; level: 'high' | 'moderate' | 'low' };
  week: { from: string; to: string; daysLogged: number; metrics: WeeklyMetric[] };
}

export const getHealthspan = (date?: string, signal?: AbortSignal) =>
  apiFetch<Healthspan>(date ? `/healthspan?date=${date}` : '/healthspan', { signal });

export function formatAmount(value: number, unit: string) {
  const digits = unit === 'g' && value < 10 ? 1 : 0;
  return `${value.toLocaleString('en-US', { maximumFractionDigits: digits })}`;
}

export const amountOf = (metric: Pick<HealthMetric, 'consumed' | 'target' | 'unit'>) =>
  `${formatAmount(metric.consumed, metric.unit)} / ${formatAmount(metric.target, metric.unit)} ${metric.unit}`;
