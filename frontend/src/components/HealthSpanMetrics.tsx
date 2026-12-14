import { useEffect, useState } from 'react';
import { errorMessage } from '../api/client';
import { amountOf, getHealthspan, type HealthMetric, type Healthspan } from '../api/healthspan';
import { useAuth } from '../auth/context';
import { CustomizeDashboard } from './CustomizeDashboard';
import { loadDashboardMetrics, saveDashboardMetrics } from './dashboardPrefs';
import './HealthSpanMetrics.css';

interface Props {
  day: string;
}

function barClass(metric: HealthMetric) {
  if (metric.status === 'low') return 'warn';
  if (metric.status === 'high') return 'over';
  return undefined;
}

export function HealthSpanMetrics({ day }: Props) {
  const { session } = useAuth();
  const userId = session?.user?.id;
  const [data, setData] = useState<Healthspan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<string[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [customizing, setCustomizing] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getHealthspan(day, controller.signal)
      .then((report) => {
        setData(report);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(err));
      });
    return () => controller.abort();
  }, [day]);

  const metrics = data?.metrics ?? [];
  const keys = enabled ?? (data ? loadDashboardMetrics(userId, data.defaultDashboard ?? []) : []);
  const shown = keys.map((key) => metrics.find((metric) => metric.key === key)).filter((m): m is HealthMetric => !!m);

  function update(next: string[]) {
    setEnabled(next);
    saveDashboardMetrics(userId, next);
  }

  return (
    <section aria-label="Health span metrics">
      <div className="section-head">
        <h2>Health span metrics</h2>
        <button type="button" className="edit-link" disabled={!data} onClick={() => setCustomizing(true)}>Edit dashboard</button>
      </div>
      {error && <p role="alert" className="status-error">{error}</p>}
      {!data && !error && <p className="muted">Loading health span metrics…</p>}
      {data && shown.length === 0 && <p className="muted">No metrics on your dashboard. Use Edit dashboard to add some.</p>}
      {shown.map((metric) => (
        <button
          type="button"
          key={metric.key}
          className="metric-card"
          aria-expanded={open === metric.key}
          data-status={metric.status}
          onClick={() => setOpen(open === metric.key ? null : metric.key)}
        >
          <span className="top"><b>{metric.label}</b><span>{amountOf(metric)}</span></span>
          <span
            className="metric-bar"
            role="meter"
            aria-label={metric.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(metric.percent, 100)}
            aria-valuetext={`${amountOf(metric)}, ${metric.percent}%`}
          >
            <i className={barClass(metric)} style={{ width: `${Math.min(metric.percent, 100)}%` }} />
          </span>
          {open === metric.key && (
            <span className="metric-detail">
              <span>{metric.research}</span>
              <span className="metric-foods">
                {metric.kind === 'limit' ? 'Tip: ' : 'Boost it with: '}{metric.foods.join(', ')}
              </span>
            </span>
          )}
        </button>
      ))}
      {shown.length > 0 && <p className="metric-hint">Tap a metric for food suggestions that improve it.</p>}
      {customizing && data && (
        <CustomizeDashboard
          metrics={metrics}
          week={data.week.metrics}
          enabled={keys}
          onChange={update}
          onClose={() => setCustomizing(false)}
        />
      )}
    </section>
  );
}
