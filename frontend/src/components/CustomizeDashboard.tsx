import { useEffect, useRef, useState } from 'react';
import type { HealthMetric, WeeklyMetric } from '../api/healthspan';

interface Props {
  metrics: HealthMetric[];
  week: WeeklyMetric[];
  enabled: string[];
  onChange: (keys: string[]) => void;
  onClose: () => void;
}

export function CustomizeDashboard({ metrics, week, enabled, onChange, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [listed, setListed] = useState(enabled);

  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    return () => sheet.close();
  }, []);

  const byKey = new Map(metrics.map((metric) => [metric.key, metric]));
  const suggested = week.filter((metric) => metric.note && !listed.includes(metric.key));
  const more = metrics.filter((metric) => !listed.includes(metric.key) && !suggested.some((s) => s.key === metric.key));

  function toggle(key: string) {
    onChange(enabled.includes(key) ? enabled.filter((k) => k !== key) : [...enabled, key]);
  }

  function add(key: string) {
    setListed((keys) => [...keys, key]);
    if (!enabled.includes(key)) onChange([...enabled, key]);
  }

  return (
    <dialog ref={dialog} className="weight-sheet customize-sheet" aria-labelledby="customize-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <h2 id="customize-title">Customize dashboard</h2>
      <p className="muted">Choose what you track on your Today screen.</p>

      <div className="cust-group" role="group" aria-label="On your dashboard">
        <h3>On your dashboard</h3>
        <div className="cust-row"><div><b>Calories</b><small>Always shown</small></div><span className="lock">locked</span></div>
        <div className="cust-row"><div><b>Protein · Fat · Carbs</b><small>Always shown</small></div><span className="lock">locked</span></div>
        {listed.map((key) => byKey.get(key)).filter((m): m is HealthMetric => !!m).map((metric) => (
          <label className="cust-row" key={metric.key}>
            <div><b>{metric.label}</b><small>{metric.blurb}</small></div>
            <input type="checkbox" role="switch" className="switch" checked={enabled.includes(metric.key)}
              aria-label={`Show ${metric.label}`} onChange={() => toggle(metric.key)} />
          </label>
        ))}
      </div>

      {suggested.length > 0 && (
        <div className="cust-group" role="group" aria-label="Suggested for you">
          <h3>Suggested for you</h3>
          {suggested.map((metric) => (
            <div className="cust-row" key={metric.key}>
              <div><b>{metric.label}</b><small>{metric.note}</small></div>
              <button type="button" className="add-btn" aria-label={`Add ${metric.label}`} onClick={() => add(metric.key)}>+</button>
            </div>
          ))}
        </div>
      )}

      {more.length > 0 && (
        <div className="cust-group" role="group" aria-label="More metrics">
          <h3>More metrics</h3>
          {more.map((metric) => (
            <div className="cust-row" key={metric.key}>
              <div><b>{metric.label}</b><small>{metric.blurb}</small></div>
              <button type="button" className="add-btn" aria-label={`Add ${metric.label}`} onClick={() => add(metric.key)}>+</button>
            </div>
          ))}
        </div>
      )}

      <button type="button" className="weight-primary customize-done" onClick={onClose}>Done</button>
    </dialog>
  );
}
