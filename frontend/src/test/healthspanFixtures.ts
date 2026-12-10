import type { HealthMetric, Healthspan, MetricStatus, WeeklyMetric } from '../api/healthspan';

const catalog = [
  { key: 'fiber', label: 'Fiber', unit: 'g', target: 30, kind: 'target', blurb: 'Gut health, satiety', foods: ['lentils', 'oats'] },
  { key: 'omega3', label: 'Omega-3', unit: 'g', target: 1.6, kind: 'target', blurb: 'EPA + DHA + ALA', foods: ['salmon', 'walnuts'] },
  { key: 'vitaminD', label: 'Vitamin D', unit: 'IU', target: 600, kind: 'target', blurb: 'Bone & immune health', foods: ['salmon', 'eggs'] },
  { key: 'magnesium', label: 'Magnesium', unit: 'mg', target: 400, kind: 'target', blurb: 'Most adults run low', foods: ['pumpkin seeds', 'almonds'] },
  { key: 'potassium', label: 'Potassium', unit: 'mg', target: 3400, kind: 'target', blurb: 'Blood pressure', foods: ['potatoes', 'beans'] },
  { key: 'sodium', label: 'Sodium', unit: 'mg', target: 2300, kind: 'limit', blurb: 'Keep under the daily limit', foods: ['herbs instead of salt'] },
] as const;

function statusOf(kind: string, percent: number): MetricStatus {
  if (kind === 'limit') return percent > 100 ? 'high' : 'ok';
  return percent >= 100 ? 'met' : percent >= 70 ? 'near' : 'low';
}

export function healthspanReport(consumed: Record<string, number>, weekPercent: Record<string, number> = {}): Healthspan {
  const metrics: HealthMetric[] = catalog.map((n) => {
    const percent = Math.round(((consumed[n.key] ?? 0) / n.target) * 100);
    return {
      ...n, foods: [...n.foods], consumed: consumed[n.key] ?? 0, percent,
      status: statusOf(n.kind, percent), research: `${n.label} research note.`,
    };
  });
  const targets = metrics.filter((m) => m.kind === 'target');
  const score = Math.round(targets.reduce((sum, m) => sum + Math.min(m.percent, 100), 0) / targets.length);
  const week: WeeklyMetric[] = catalog.map((n) => {
    const averagePercent = weekPercent[n.key] ?? 100;
    const status = statusOf(n.kind, averagePercent);
    return {
      key: n.key, label: n.label, unit: n.unit, kind: n.kind, target: n.target,
      averageDaily: (averagePercent * n.target) / 100, averagePercent, status,
      note: status === 'low' ? 'Low in your diet this week' : status === 'high' ? 'High in your diet this week' : '',
    };
  });
  return {
    date: '2026-11-16',
    foodsLogged: Object.keys(consumed).length ? 3 : 0,
    defaultDashboard: ['fiber', 'omega3', 'vitaminD', 'magnesium'],
    metrics,
    gaps: targets.filter((m) => m.status === 'low').sort((a, b) => a.percent - b.percent).map((m) => m.key),
    compliance: { score, level: score >= 75 ? 'high' : score >= 50 ? 'moderate' : 'low' },
    week: { from: '2026-11-10', to: '2026-11-16', daysLogged: 2, metrics: week },
  };
}

export const refinedCarbsDay = () =>
  healthspanReport({ fiber: 5.2, omega3: 0.1, vitaminD: 1, magnesium: 145, potassium: 917, sodium: 958 });

export const balancedDay = () =>
  healthspanReport({ fiber: 22, omega3: 6.5, vitaminD: 1310, magnesium: 188, potassium: 3400, sodium: 152 }, { potassium: 50, sodium: 130 });
